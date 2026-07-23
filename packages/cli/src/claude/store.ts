import { createReadStream, existsSync, readdirSync, statSync, watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  addUsage,
  EMPTY_USAGE,
  estimateCostUsd,
  type ClaudeEntry,
  type ClaudeSessionDetail,
  type ClaudeSessionSummary,
  type NodeUsage,
} from "@skynet/shared";

/** Claude Code が全セッションの transcript を書き出すディレクトリ。 */
export function claudeProjectsDir(): string {
  return process.env.SKYNET_CLAUDE_PROJECTS ?? join(homedir(), ".claude", "projects");
}

const ENTRY_CAP = 1000;
const TEXT_CAP = 8000;
const ACTIVE_WINDOW_MS = 2 * 60 * 1000;
/** 初回スキャンの対象を最近のセッションに限定する（巨大ホームディレクトリ対策）。 */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

interface SessionCache {
  sessionId: string;
  file: string;
  projectDir: string;
  /** events.jsonl と同じ方式: 解析済みバイト位置から差分だけ読む */
  offset: number;
  seq: number;
  mtimeMs: number;
  title?: string;
  firstPrompt?: string;
  cwd?: string;
  gitBranch?: string;
  models: Set<string>;
  /** 同一 API 応答が content ブロックごとに複数行で書かれるため message.id で重複排除 */
  seenMessageIds: Set<string>;
  totalUsage: NodeUsage;
  turns: number;
  entries: ClaudeEntry[];
  truncated: boolean;
}

type ChangeListener = (
  sessionId: string,
  entries: ClaudeEntry[],
  summary: ClaudeSessionSummary,
) => void;

/**
 * Claude Code の transcript を増分パースして表示用モデルに変換するストア。
 * fs.watch で変更を検知し、購読者へ新規エントリを配信する。
 */
export class ClaudeStore {
  private cache = new Map<string, SessionCache>();
  private listeners = new Set<ChangeListener>();
  private watcher: FSWatcher | undefined;
  private pending = new Set<string>();
  private flushTimer: NodeJS.Timeout | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  start(): void {
    const root = claudeProjectsDir();
    if (!existsSync(root)) return;
    this.watcher = watch(root, { recursive: true }, (_event, filename) => {
      if (!filename || !String(filename).endsWith(".jsonl")) return;
      this.pending.add(join(root, String(filename)));
      this.flushTimer ??= setTimeout(() => void this.flush(), 100);
    });
  }

  stop(): void {
    this.watcher?.close();
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
  }

  onChange(listener: ChangeListener): void {
    this.listeners.add(listener);
  }

  /** 全セッションの概要（更新の新しい順）。呼ぶたびに差分だけ追加パースする。 */
  async list(): Promise<ClaudeSessionSummary[]> {
    const root = claudeProjectsDir();
    if (existsSync(root)) {
      for (const dirent of readdirSync(root, { withFileTypes: true })) {
        if (!dirent.isDirectory()) continue;
        const dir = join(root, dirent.name);
        for (const name of readdirSync(dir)) {
          if (!name.endsWith(".jsonl")) continue;
          const file = join(dir, name);
          const sessionId = name.slice(0, -".jsonl".length);
          if (!this.cache.has(sessionId)) {
            const stat = statSync(file, { throwIfNoEntry: false });
            if (!stat || Date.now() - stat.mtimeMs > MAX_AGE_MS) continue;
          }
          await this.parse(this.ensureCache(file));
        }
      }
    }
    return [...this.cache.values()]
      .filter((c) => c.entries.length > 0)
      .map((c) => this.summarize(c))
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  }

  async detail(sessionId: string): Promise<ClaudeSessionDetail | null> {
    if (!this.cache.has(sessionId)) await this.list();
    const c = this.cache.get(sessionId);
    if (!c) return null;
    await this.parse(c);
    return { summary: this.summarize(c), entries: [...c.entries], truncated: c.truncated };
  }

  private ensureCache(file: string): SessionCache {
    const sessionId = basename(file, ".jsonl");
    let c = this.cache.get(sessionId);
    if (!c) {
      c = {
        sessionId,
        file,
        projectDir: basename(dirname(file)),
        offset: 0,
        seq: 0,
        mtimeMs: 0,
        models: new Set(),
        seenMessageIds: new Set(),
        totalUsage: { ...EMPTY_USAGE },
        turns: 0,
        entries: [],
        truncated: false,
      };
      this.cache.set(sessionId, c);
    }
    return c;
  }

  /** パースはストア全体で直列化する（poll と watcher の同時実行による二重読みを防ぐ）。 */
  private parse(c: SessionCache): Promise<ClaudeEntry[]> {
    const job = this.queue.then(() => this.parseIncrement(c));
    this.queue = job.catch(() => undefined);
    return job.catch(() => []);
  }

  private async parseIncrement(c: SessionCache): Promise<ClaudeEntry[]> {
    const stat = statSync(c.file, { throwIfNoEntry: false });
    if (!stat) return [];
    if (stat.size < c.offset) c.offset = 0; // rotate/truncate: 最初から読み直す
    c.mtimeMs = stat.mtimeMs;
    if (stat.size === c.offset) return [];

    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      createReadStream(c.file, { start: c.offset, end: stat.size - 1 })
        .on("data", (chunk) => chunks.push(chunk as Buffer))
        .on("end", resolve)
        .on("error", reject);
    });
    const buffer = Buffer.concat(chunks);
    const lastNewline = buffer.lastIndexOf(0x0a);
    if (lastNewline === -1) return []; // 完結した行がまだない

    c.offset += lastNewline + 1;
    const fresh: ClaudeEntry[] = [];
    for (const line of buffer.subarray(0, lastNewline).toString("utf8").split("\n")) {
      if (line.trim()) this.ingestLine(c, line, fresh);
    }
    c.entries = c.entries.concat(fresh);
    if (c.entries.length > ENTRY_CAP) {
      c.entries.splice(0, c.entries.length - ENTRY_CAP);
      c.truncated = true;
    }
    return fresh.slice(-ENTRY_CAP);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private ingestLine(c: SessionCache, line: string, fresh: ClaudeEntry[]): void {
    let obj: any;
    try {
      obj = JSON.parse(line);
    } catch {
      return;
    }
    if (!obj || typeof obj !== "object" || obj.isMeta === true) return;
    const ts = typeof obj.timestamp === "string" ? obj.timestamp : new Date(c.mtimeMs).toISOString();
    const sidechain = obj.isSidechain === true;
    if (typeof obj.cwd === "string") c.cwd = obj.cwd;
    if (typeof obj.gitBranch === "string" && obj.gitBranch) c.gitBranch = obj.gitBranch;
    const push = (entry: Omit<ClaudeEntry, "seq" | "ts">) => {
      fresh.push({ seq: c.seq++, ts, ...(sidechain ? { sidechain } : {}), ...entry });
    };

    switch (obj.type) {
      case "custom-title": {
        if (typeof obj.customTitle === "string") c.title = obj.customTitle;
        return;
      }
      case "user": {
        const content = obj.message?.content;
        const texts: string[] = [];
        if (typeof content === "string") texts.push(content);
        else if (Array.isArray(content)) {
          for (const block of content) {
            if (block?.type === "text" && typeof block.text === "string") texts.push(block.text);
          }
        }
        for (const text of texts) {
          // command ラッパや system-reminder、割り込み注記はプロンプトではないので除外
          if (text.startsWith("<") || text.startsWith("Caveat:") || text.startsWith("[Request interrupted")) continue;
          if (!sidechain) c.turns += 1;
          c.firstPrompt ??= text.slice(0, 120);
          push({ kind: "user", text: clip(text) });
        }
        return;
      }
      case "assistant": {
        const message = obj.message;
        if (!message || typeof message !== "object") return;
        const model = typeof message.model === "string" ? message.model : "unknown";
        const messageId = typeof message.id === "string" ? message.id : undefined;
        if (message.usage && messageId && !c.seenMessageIds.has(messageId)) {
          c.seenMessageIds.add(messageId);
          c.models.add(model);
          const usage = toUsage(message.usage, model);
          c.totalUsage = addUsage(c.totalUsage, usage);
          push({ kind: "meta", meta: { model, usage } });
        }
        for (const block of Array.isArray(message.content) ? message.content : []) {
          if (block?.type === "thinking" && typeof block.thinking === "string" && block.thinking) {
            push({ kind: "thinking", text: clip(block.thinking) });
          } else if (block?.type === "text" && typeof block.text === "string" && block.text) {
            push({ kind: "text", text: clip(block.text) });
          } else if (block?.type === "tool_use" && typeof block.name === "string") {
            push({ kind: "tool", tool: { name: block.name, detail: toolDetail(block.input) } });
          }
        }
        return;
      }
      default:
        return;
    }
  }

  private async flush(): Promise<void> {
    this.flushTimer = undefined;
    const files = [...this.pending];
    this.pending.clear();
    for (const file of files) {
      if (!existsSync(file)) continue;
      const c = this.ensureCache(file);
      const fresh = await this.parse(c);
      if (fresh.length === 0) continue;
      const summary = this.summarize(c);
      for (const listener of this.listeners) listener(c.sessionId, fresh, summary);
    }
  }

  private summarize(c: SessionCache): ClaudeSessionSummary {
    return {
      sessionId: c.sessionId,
      projectDir: c.projectDir,
      cwd: c.cwd ?? c.projectDir,
      title: c.title ?? c.firstPrompt ?? c.sessionId.slice(0, 8),
      gitBranch: c.gitBranch,
      updatedAt: new Date(c.mtimeMs).toISOString(),
      active: Date.now() - c.mtimeMs < ACTIVE_WINDOW_MS,
      totalUsage: c.totalUsage,
      models: [...c.models],
      turns: c.turns,
    };
  }
}

function clip(text: string): string {
  return text.length > TEXT_CAP ? `${text.slice(0, TEXT_CAP)}\n…（省略）` : text;
}

function toolDetail(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const record = input as Record<string, unknown>;
  const picked =
    record.command ?? record.file_path ?? record.pattern ?? record.query ?? record.url ??
    record.description ?? record.prompt;
  const text = typeof picked === "string" ? picked : JSON.stringify(record);
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 120 ? `${flat.slice(0, 120)}…` : flat;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toUsage(raw: any, model: string): NodeUsage {
  const usage = {
    inputTokens: Number(raw.input_tokens ?? 0),
    outputTokens: Number(raw.output_tokens ?? 0),
    cacheReadTokens: Number(raw.cache_read_input_tokens ?? 0),
    cacheWriteTokens: Number(raw.cache_creation_input_tokens ?? 0),
  };
  return { ...usage, costUsd: estimateCostUsd(model, usage) };
}
