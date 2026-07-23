import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { WebSocketServer, WebSocket } from "ws";
import type {
  ClaudeEntry,
  ClaudeSessionDetail,
  ClaudeSessionSummary,
  RunEvent,
  RunState,
} from "@skynet/shared";
import { ClaudeStore } from "../claude/store.js";
import { listRuns, loadEvents, loadState } from "../engine/store.js";
import { SKYNET_VERSION } from "../version.js";
import { RunWatcher } from "./watcher.js";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".map": "application/json",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

function webDistDir(): string {
  // Resolves to packages/web/dist both from src (tsx) and dist (built) layouts.
  return fileURLToPath(new URL("../../../web/dist", import.meta.url));
}

/** True when the URL answers as a skynet UI server (any version). */
export async function isSkynetServer(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    const body = (await res.json()) as { app?: string };
    return body.app === "skynet";
  } catch {
    return false;
  }
}

type ClientMessage =
  | { type: "subscribe"; runId: string }
  | { type: "subscribeClaude"; sessionId: string };
type ServerMessage =
  | { type: "snapshot"; state: RunState; events: RunEvent[] }
  | { type: "event"; event: RunEvent }
  | { type: "state"; state: RunState }
  | { type: "claudeSnapshot"; detail: ClaudeSessionDetail }
  | {
      type: "claudeUpdate";
      sessionId: string;
      entries: ClaudeEntry[];
      summary: ClaudeSessionSummary;
    };

export function startServer(port: number): Promise<{ url: string; close: () => void }> {
  const app = new Hono();
  const subscribers = new Map<string, Set<WebSocket>>();
  const claudeSubscribers = new Map<string, Set<WebSocket>>();

  const claudeStore = new ClaudeStore();
  claudeStore.start();
  claudeStore.onChange((sessionId, entries, summary) => {
    const clients = claudeSubscribers.get(sessionId);
    if (clients) broadcast(clients, { type: "claudeUpdate", sessionId, entries, summary });
  });

  const watcher = new RunWatcher({
    onEvents: (runId, events) => {
      const clients = subscribers.get(runId);
      if (!clients) return;
      for (const event of events) {
        broadcast(clients, { type: "event", event });
      }
    },
    onState: (runId, state) => {
      const clients = subscribers.get(runId);
      if (clients) broadcast(clients, { type: "state", state });
    },
  });
  watcher.start();

  // Identifies this process as a skynet UI server so a second `skynet ui`
  // (e.g. from another Claude Code session) can reuse it instead of failing.
  app.get("/api/health", (c) => c.json({ app: "skynet", version: SKYNET_VERSION }));

  app.get("/api/runs", (c) => c.json(listRuns()));
  app.get("/api/claude/sessions", async (c) => c.json(await claudeStore.list()));
  app.get("/api/runs/:id", (c) => {
    try {
      const runId = c.req.param("id");
      return c.json({ state: loadState(runId), events: loadEvents(runId) });
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404);
    }
  });

  const dist = webDistDir();
  app.get("*", (c) => {
    if (!existsSync(dist)) {
      return c.text("web UI is not built yet — run: pnpm --filter @skynet/web build", 503);
    }
    const requested = normalize(new URL(c.req.url).pathname).replace(/^\/+/, "");
    const candidate = join(dist, requested);
    const file = requested !== "" && !requested.includes("..") && existsSync(candidate) && extname(candidate) !== ""
      ? candidate
      : join(dist, "index.html");
    const body = readFileSync(file);
    return c.body(body, 200, {
      "content-type": MIME_TYPES[extname(file)] ?? "application/octet-stream",
    });
  });

  return new Promise((resolvePromise, rejectPromise) => {
    const server = serve({ fetch: app.fetch, port }, () => {
      const url = `http://localhost:${port}`;
      resolvePromise({
        url,
        close: () => {
          watcher.stop();
          claudeStore.stop();
          wss.close();
          server.close();
        },
      });
    });

    server.on("error", (error: NodeJS.ErrnoException) => {
      watcher.stop();
      if (error.code === "EADDRINUSE") {
        rejectPromise(
          new Error(
            `ポート ${port} は使用中です。既に skynet ui が起動していないか確認するか、--port で別のポートを指定してください`,
          ),
        );
      } else {
        rejectPromise(error);
      }
    });

    const wss = new WebSocketServer({ server: server as import("node:http").Server, path: "/ws" });
    // ws re-emits listen errors on itself; the http server handler above
    // already rejects with a readable message, so just prevent the throw.
    wss.on("error", () => {});
    wss.on("connection", (socket) => {
      let subscribedRunId: string | undefined;
      let subscribedClaudeId: string | undefined;
      socket.on("message", (data) => {
        void (async () => {
          try {
            const message = JSON.parse(String(data)) as ClientMessage;
            if (message.type === "subscribe") {
              if (subscribedRunId) subscribers.get(subscribedRunId)?.delete(socket);
              subscribedRunId = message.runId;

              const state = loadState(message.runId);
              const events = loadEvents(message.runId);
              watcher.markCaughtUp(message.runId);
              send(socket, { type: "snapshot", state, events });

              addTo(subscribers, message.runId, socket);
            } else if (message.type === "subscribeClaude") {
              if (subscribedClaudeId) claudeSubscribers.get(subscribedClaudeId)?.delete(socket);
              subscribedClaudeId = message.sessionId;

              const detail = await claudeStore.detail(message.sessionId);
              if (!detail) return;
              send(socket, { type: "claudeSnapshot", detail });

              addTo(claudeSubscribers, message.sessionId, socket);
            }
          } catch {
            // ignore malformed client messages
          }
        })();
      });
      socket.on("close", () => {
        if (subscribedRunId) subscribers.get(subscribedRunId)?.delete(socket);
        if (subscribedClaudeId) claudeSubscribers.get(subscribedClaudeId)?.delete(socket);
      });
    });
  });
}

function addTo(map: Map<string, Set<WebSocket>>, key: string, socket: WebSocket): void {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(socket);
}

function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function broadcast(clients: Set<WebSocket>, message: ServerMessage): void {
  for (const client of clients) send(client, message);
}
