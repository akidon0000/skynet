import { useEffect, useRef, useState } from "react";
import type {
  ClaudeEntry,
  ClaudeSessionDetail,
  ClaudeSessionSummary,
  RunEvent,
  RunState,
  RunSummary,
} from "@skynet/shared";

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

/** Polls the run list so new `skynet run` invocations appear automatically. */
export function useRuns(): RunSummary[] {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch("/api/runs");
        if (res.ok && active) setRuns((await res.json()) as RunSummary[]);
      } catch {
        // server restarting; keep the last list
      }
    };
    void load();
    const timer = setInterval(load, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  return runs;
}

/** Server identity from /api/health (null while unknown / old server). */
export function useServerInfo(): { version: string } | null {
  const [info, setInfo] = useState<{ version: string } | null>(null);
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/health");
        if (!res.ok) return;
        const body = (await res.json()) as { app?: string; version?: string };
        if (body.app === "skynet" && body.version) setInfo({ version: body.version });
      } catch {
        // old server without /api/health
      }
    })();
  }, []);
  return info;
}

/**
 * Subscribes to one run over WebSocket. Reconnects automatically when the
 * server restarts (each reconnect receives a fresh snapshot); events are
 * deduped by seq.
 */
export function useRun(runId: string | null): {
  state: RunState | null;
  events: RunEvent[];
  connected: boolean;
} {
  const [state, setState] = useState<RunState | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const lastSeq = useRef(-1);

  useEffect(() => {
    if (!runId) return;
    setState(null);
    setEvents([]);
    lastSeq.current = -1;

    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | undefined;

    const connect = () => {
      if (disposed) return;
      const protocol = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${protocol}://${location.host}/ws`);
      socket.onopen = () => {
        setConnected(true);
        socket?.send(JSON.stringify({ type: "subscribe", runId }));
      };
      socket.onmessage = (raw) => {
        const message = JSON.parse(String(raw.data)) as ServerMessage;
        if (message.type === "snapshot") {
          setState(message.state);
          setEvents(message.events);
          lastSeq.current = message.events.at(-1)?.seq ?? -1;
        } else if (message.type === "event") {
          if (message.event.seq > lastSeq.current) {
            lastSeq.current = message.event.seq;
            setEvents((prev) => [...prev, message.event]);
          }
        } else if (message.type === "state") {
          setState(message.state);
        }
      };
      socket.onclose = () => {
        setConnected(false);
        if (!disposed) retryTimer = window.setTimeout(connect, 2000);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      socket?.close();
    };
  }, [runId]);

  return { state, events, connected };
}

/** Claude Code セッション一覧（2秒ポーリング）。 */
export function useClaudeSessions(): ClaudeSessionSummary[] {
  const [sessions, setSessions] = useState<ClaudeSessionSummary[]>([]);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch("/api/claude/sessions");
        if (res.ok && active) setSessions((await res.json()) as ClaudeSessionSummary[]);
      } catch {
        // server restarting; keep the last list
      }
    };
    void load();
    const timer = setInterval(load, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  return sessions;
}

/** 1つの Claude Code セッションを WebSocket で購読（useRun と同じ再接続戦略）。 */
export function useClaudeSession(sessionId: string | null): {
  detail: ClaudeSessionDetail | null;
  connected: boolean;
} {
  const [detail, setDetail] = useState<ClaudeSessionDetail | null>(null);
  const [connected, setConnected] = useState(false);
  const lastSeq = useRef(-1);

  useEffect(() => {
    if (!sessionId) return;
    setDetail(null);
    lastSeq.current = -1;

    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | undefined;

    const connect = () => {
      if (disposed) return;
      const protocol = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${protocol}://${location.host}/ws`);
      socket.onopen = () => {
        setConnected(true);
        socket?.send(JSON.stringify({ type: "subscribeClaude", sessionId }));
      };
      socket.onmessage = (raw) => {
        const message = JSON.parse(String(raw.data)) as ServerMessage;
        if (message.type === "claudeSnapshot") {
          setDetail(message.detail);
          lastSeq.current = message.detail.entries.at(-1)?.seq ?? -1;
        } else if (message.type === "claudeUpdate" && message.sessionId === sessionId) {
          const fresh = message.entries.filter((e) => e.seq > lastSeq.current);
          if (fresh.length > 0) lastSeq.current = fresh.at(-1)!.seq;
          setDetail((prev) =>
            prev
              ? { ...prev, summary: message.summary, entries: [...prev.entries, ...fresh] }
              : prev,
          );
        }
      };
      socket.onclose = () => {
        setConnected(false);
        if (!disposed) retryTimer = window.setTimeout(connect, 2000);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      socket?.close();
    };
  }, [sessionId]);

  return { detail, connected };
}
