import { watch, type FSWatcher } from "node:fs";
import { open } from "node:fs/promises";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { RunEvent, RunState } from "@skynet/shared";
import { loadState, runsDir } from "../engine/store.js";

export interface RunUpdateListener {
  onEvents: (runId: string, events: RunEvent[]) => void;
  onState: (runId: string, state: RunState) => void;
}

/**
 * Tails `~/.skynet/runs/<runId>/{events.jsonl,state.json}` so a `skynet run`
 * in another process is streamed live to UI clients with no IPC.
 */
export class RunWatcher {
  private offsets = new Map<string, number>();
  private watcher: FSWatcher | undefined;
  private pending = new Set<string>();
  private flushTimer: NodeJS.Timeout | undefined;

  constructor(private readonly listener: RunUpdateListener) {}

  start(): void {
    mkdirSync(runsDir(), { recursive: true });
    this.watcher = watch(runsDir(), { recursive: true }, (_eventType, filename) => {
      if (!filename) return;
      const parts = filename.split("/");
      if (parts.length !== 2) return;
      const [runId, file] = parts as [string, string];
      if (file === "events.jsonl" || file === "state.json") {
        this.pending.add(runId);
        this.scheduleFlush();
      }
    });
  }

  stop(): void {
    this.watcher?.close();
    if (this.flushTimer) clearTimeout(this.flushTimer);
  }

  /**
   * Starts tailing from the current end of file for a run we haven't tracked
   * yet. Already-tracked runs keep their offset — late subscribers may then
   * receive events overlapping their snapshot, so clients dedupe by `seq`.
   */
  markCaughtUp(runId: string): void {
    if (this.offsets.has(runId)) return;
    const file = join(runsDir(), runId, "events.jsonl");
    this.offsets.set(runId, existsSync(file) ? statSync(file).size : 0);
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      const runIds = [...this.pending];
      this.pending.clear();
      for (const runId of runIds) void this.flush(runId);
    }, 50);
  }

  private async flush(runId: string): Promise<void> {
    try {
      const events = await this.readNewEvents(runId);
      if (events.length > 0) this.listener.onEvents(runId, events);
      this.listener.onState(runId, loadState(runId));
    } catch {
      // state.json may be mid-write; the next change event retries
    }
  }

  private async readNewEvents(runId: string): Promise<RunEvent[]> {
    const file = join(runsDir(), runId, "events.jsonl");
    if (!existsSync(file)) return [];
    const size = statSync(file).size;
    const offset = this.offsets.get(runId) ?? 0;
    if (size <= offset) return [];

    const handle = await open(file, "r");
    try {
      const buffer = Buffer.alloc(size - offset);
      await handle.read(buffer, 0, buffer.length, offset);
      this.offsets.set(runId, size);
      return buffer
        .toString("utf8")
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as RunEvent);
    } finally {
      await handle.close();
    }
  }
}
