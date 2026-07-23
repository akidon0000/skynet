import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  validateWorkflow,
  workflowSchema,
  type RunEvent,
  type Workflow,
} from "@skynet/shared";
import { createRunState, WorkflowRunner } from "./runner.js";
import { loadEvents, loadState } from "./store.js";
import { renderTemplate } from "./template.js";
import { SAMPLE_WORKFLOW } from "../commands/init.js";

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "skynet-test-"));
  process.env.SKYNET_HOME = home;
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  delete process.env.SKYNET_HOME;
});

function makeWorkflow(overrides: Record<string, unknown>): Workflow {
  const parsed = workflowSchema.parse({
    name: "test",
    start: "a",
    ...overrides,
  });
  expect(validateWorkflow(parsed)).toEqual([]);
  return parsed;
}

async function runToEnd(workflow: Workflow, task = "task") {
  const state = createRunState(workflow, task);
  const events: RunEvent[] = [];
  const runner = new WorkflowRunner(state, {
    cwd: process.cwd(),
    onEvent: (e) => events.push(e),
  });
  const finished = await runner.run();
  return { finished, events };
}

describe("workflowSchema", () => {
  it("parses the bundled sample workflow", () => {
    const workflow = workflowSchema.parse(parse(SAMPLE_WORKFLOW));
    expect(validateWorkflow(workflow)).toEqual([]);
    expect(workflow.defaults.model).toBe("claude-haiku-4-5");
    expect(Object.keys(workflow.nodes)).toContain("plan_review");
  });

  it("rejects transitions to missing nodes", () => {
    const workflow = workflowSchema.parse({
      name: "broken",
      start: "a",
      nodes: {
        a: { type: "script", command: "true", transitions: [{ key: "go", to: "nowhere" }] },
        end: { type: "terminal" },
      },
    });
    expect(validateWorkflow(workflow)).toContainEqual(expect.stringContaining("nowhere"));
  });
});

describe("renderTemplate", () => {
  it("substitutes task, input, and node outputs", () => {
    const result = renderTemplate("T={{task}} I={{input}} P={{outputs.plan}} U={{unknown}}", {
      task: "build",
      input: "prev",
      outputs: { plan: "the plan" },
    });
    expect(result).toBe("T=build I=prev P=the plan U={{unknown}}");
  });
});

describe("WorkflowRunner", () => {
  it("runs a linear script pipeline to completion and checkpoints state", async () => {
    const workflow = makeWorkflow({
      nodes: {
        a: {
          type: "script",
          command: "echo hello-from-a",
          transitions: [{ key: "done", to: "b" }],
        },
        b: {
          type: "script",
          command: 'echo "got: $SKYNET_INPUT"',
          transitions: [{ key: "done", to: "end" }],
        },
        end: { type: "terminal" },
      },
    });

    const { finished, events } = await runToEnd(workflow);
    expect(finished.status).toBe("completed");
    expect(finished.nodeStates.a!.status).toBe("passed");
    expect(finished.nodeStates.b!.lastOutput).toBe("got: hello-from-a");

    const types = events.map((e) => e.type);
    expect(types[0]).toBe("run_started");
    expect(types.at(-1)).toBe("run_finished");

    const persisted = loadState(finished.runId);
    expect(persisted.status).toBe("completed");
    expect(loadEvents(finished.runId).length).toBe(events.length);
  });

  it("stops when a transition exceeds maxLoops", async () => {
    const workflow = makeWorkflow({
      nodes: {
        a: {
          type: "script",
          command: `echo '{"transition": "retry"}'`,
          transitions: [
            { key: "retry", to: "a", maxLoops: 2 },
            { key: "done", to: "end" },
          ],
        },
        end: { type: "terminal" },
      },
    });

    const { finished } = await runToEnd(workflow);
    expect(finished.status).toBe("stopped");
    expect(finished.finishReason).toContain("loop limit exceeded on a:retry");
    expect(finished.nodeStates.a!.attempts).toBe(3);
  });

  it("fails the run when a script exits non-zero", async () => {
    const workflow = makeWorkflow({
      nodes: {
        a: { type: "script", command: "exit 3", transitions: [{ key: "done", to: "end" }] },
        end: { type: "terminal" },
      },
    });

    const { finished } = await runToEnd(workflow);
    expect(finished.status).toBe("failed");
    expect(finished.nodeStates.a!.status).toBe("failed");
  });

  it("fans out to parallel branches and merges them at a join", async () => {
    const workflow = makeWorkflow({
      nodes: {
        a: {
          type: "script",
          command: "echo start",
          transitions: [{ key: "fan", to: ["b1", "b2"] }],
        },
        b1: { type: "script", command: "echo out-1", transitions: [{ key: "done", to: "j" }] },
        b2: { type: "script", command: "echo out-2", transitions: [{ key: "done", to: "j" }] },
        j: { type: "join", transitions: [{ key: "next", to: "c" }] },
        c: {
          type: "script",
          command: 'echo "$SKYNET_INPUT"',
          transitions: [{ key: "done", to: "end" }],
        },
        end: { type: "terminal" },
      },
    });

    const { finished } = await runToEnd(workflow);
    expect(finished.status).toBe("completed");
    expect(finished.nodeStates.c!.lastOutput).toContain("out-1");
    expect(finished.nodeStates.c!.lastOutput).toContain("out-2");
  });

  it("parks at a human node without a gate and resumes with one", async () => {
    const workflow = makeWorkflow({
      nodes: {
        a: { type: "script", command: "echo draft", transitions: [{ key: "done", to: "gate" }] },
        gate: {
          type: "human",
          message: "approve?",
          transitions: [
            { key: "approve", to: "end" },
            { key: "reject", to: "a" },
          ],
        },
        end: { type: "terminal" },
      },
    });

    const state = createRunState(workflow, "task");
    const first = new WorkflowRunner(state, { cwd: process.cwd() });
    const parked = await first.run();
    expect(parked.status).toBe("waiting_human");
    expect(parked.nodeStates.gate!.status).toBe("waiting_human");

    const reloaded = loadState(parked.runId);
    reloaded.status = "running";
    const second = new WorkflowRunner(reloaded, {
      cwd: process.cwd(),
      initialSeq: loadEvents(parked.runId).length,
      humanGate: async () => ({ transition: "approve" }),
    });
    const finished = await second.run();
    expect(finished.status).toBe("completed");
    expect(finished.nodeStates.gate!.status).toBe("passed");
  });
});
