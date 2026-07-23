import { resolve } from "node:path";
import pc from "picocolors";
import { WorkflowRunner } from "../engine/runner.js";
import { loadEvents, loadState } from "../engine/store.js";
import { terminalHumanGate } from "../human-gate.js";
import { reportEvent } from "../reporter.js";

export async function resumeCommand(runId: string, opts: { cwd?: string }): Promise<void> {
  const state = loadState(runId);
  if (state.status === "completed") {
    console.log(pc.green(`run ${runId} は既に完了しています`));
    return;
  }
  state.status = "running";

  const abortController = new AbortController();
  process.on("SIGINT", () => abortController.abort());

  const runner = new WorkflowRunner(state, {
    cwd: resolve(opts.cwd ?? process.cwd()),
    humanGate: terminalHumanGate,
    onEvent: reportEvent,
    abortSignal: abortController.signal,
    initialSeq: loadEvents(runId).length,
  });

  console.log(pc.bold(`↻ resume ${runId}`));
  const finished = await runner.run();
  if (finished.status === "failed") process.exitCode = 1;
}
