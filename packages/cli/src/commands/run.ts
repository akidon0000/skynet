import { resolve } from "node:path";
import pc from "picocolors";
import { loadWorkflowFile } from "../workflow-file.js";
import { createRunState, WorkflowRunner } from "../engine/runner.js";
import { terminalHumanGate } from "../human-gate.js";
import { reportEvent } from "../reporter.js";

export interface RunCommandOptions {
  cwd?: string;
  model?: string;
}

export async function runCommand(
  workflowPath: string,
  task: string,
  opts: RunCommandOptions,
): Promise<void> {
  const workflow = loadWorkflowFile(resolve(workflowPath));
  if (opts.model) workflow.defaults.model = opts.model;

  const state = createRunState(workflow, task);
  const abortController = new AbortController();
  process.on("SIGINT", () => {
    console.log(pc.yellow("\n中断します（チェックポイント保存済み。resume で再開できます）"));
    abortController.abort();
  });

  const runner = new WorkflowRunner(state, {
    cwd: resolve(opts.cwd ?? process.cwd()),
    humanGate: terminalHumanGate,
    onEvent: reportEvent,
    abortSignal: abortController.signal,
  });

  const finished = await runner.run();
  console.log(
    pc.dim(
      `tokens in=${finished.totalUsage.inputTokens} out=${finished.totalUsage.outputTokens} ` +
        `cost=$${finished.totalUsage.costUsd.toFixed(4)}`,
    ),
  );
  console.log(pc.dim(`run id: ${finished.runId}（skynet ui でグラフ表示）`));
  if (finished.status === "failed") process.exitCode = 1;
}
