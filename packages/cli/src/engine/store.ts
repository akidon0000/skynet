import { mkdirSync, readFileSync, readdirSync, existsSync, appendFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RunEvent, RunState, RunSummary } from "@skynet/shared";

export function skynetHome(): string {
  return process.env.SKYNET_HOME ?? join(homedir(), ".skynet");
}

export function runsDir(): string {
  return join(skynetHome(), "runs");
}

function runDir(runId: string): string {
  return join(runsDir(), runId);
}

export function saveState(state: RunState): void {
  const dir = runDir(state.runId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "state.json"), JSON.stringify(state, null, 2));
}

export function loadState(runId: string): RunState {
  const file = join(runDir(runId), "state.json");
  if (!existsSync(file)) {
    throw new Error(`run "${runId}" not found under ${runsDir()}`);
  }
  return JSON.parse(readFileSync(file, "utf8")) as RunState;
}

export function appendEvent(event: RunEvent): void {
  const dir = runDir(event.runId);
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, "events.jsonl"), `${JSON.stringify(event)}\n`);
}

export function loadEvents(runId: string): RunEvent[] {
  const file = join(runDir(runId), "events.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as RunEvent);
}

export function listRuns(): RunSummary[] {
  if (!existsSync(runsDir())) return [];
  const summaries: RunSummary[] = [];
  for (const entry of readdirSync(runsDir(), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try {
      const state = loadState(entry.name);
      summaries.push({
        runId: state.runId,
        workflowName: state.workflow.name,
        task: state.task,
        status: state.status,
        createdAt: state.createdAt,
        updatedAt: state.updatedAt,
        totalUsage: state.totalUsage,
      });
    } catch {
      // skip corrupt run dirs rather than failing the whole listing
    }
  }
  return summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
