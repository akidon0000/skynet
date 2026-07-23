import { randomBytes } from "node:crypto";
import {
  addUsage,
  EMPTY_USAGE,
  transitionTargets,
  type HumanNode,
  type RunEvent,
  type RunState,
  type TokenState,
  type Transition,
  type Workflow,
  type WorkflowNode,
} from "@skynet/shared";
import { executeAgentNode, AgentNodeError, type NodeResult } from "./agent.js";
import { executeScriptNode } from "./script.js";
import { appendEvent, saveState } from "./store.js";
import type { TemplateVars } from "./template.js";

export type HumanGate = (
  node: HumanNode,
  ctx: { runId: string; nodeKey: string; message?: string },
) => Promise<{ transition: string; output?: string }>;

export interface RunnerOptions {
  cwd: string;
  /** Answers human nodes. When omitted the run parks as waiting_human. */
  humanGate?: HumanGate;
  onEvent?: (event: RunEvent) => void;
  abortSignal?: AbortSignal;
  /** Next event sequence number (used when resuming). */
  initialSeq?: number;
}

export function newRunId(): string {
  const now = new Date();
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\..+$/, "")
    .replace("T", "-");
  return `run-${stamp}-${randomBytes(2).toString("hex")}`;
}

export function createRunState(workflow: Workflow, task: string): RunState {
  const now = new Date().toISOString();
  return {
    runId: newRunId(),
    task,
    status: "running",
    createdAt: now,
    updatedAt: now,
    workflow,
    nodeStates: Object.fromEntries(
      Object.keys(workflow.nodes).map((key) => [
        key,
        { status: "pending" as const, attempts: 0, usage: EMPTY_USAGE },
      ]),
    ),
    transitionCounts: {},
    tokens: [{ id: "t0", nodeKey: workflow.start }],
    totalUsage: EMPTY_USAGE,
  };
}

export class WorkflowRunner {
  private seq: number;
  private tokenCounter: number;

  constructor(
    private readonly state: RunState,
    private readonly opts: RunnerOptions,
  ) {
    this.seq = opts.initialSeq ?? 0;
    this.tokenCounter = state.tokens.length;
  }

  private emit(event: Omit<RunEvent, "runId" | "seq" | "ts">): void {
    const full = {
      ...event,
      runId: this.state.runId,
      seq: this.seq++,
      ts: new Date().toISOString(),
    } as RunEvent;
    appendEvent(full);
    this.opts.onEvent?.(full);
  }

  private checkpoint(): void {
    this.state.updatedAt = new Date().toISOString();
    saveState(this.state);
  }

  private node(key: string): WorkflowNode {
    const node = this.state.workflow.nodes[key];
    if (!node) throw new Error(`unknown node "${key}"`);
    return node;
  }

  private vars(token: TokenState): TemplateVars {
    const outputs: Record<string, string> = {};
    for (const [key, ns] of Object.entries(this.state.nodeStates)) {
      if (ns.lastOutput !== undefined) outputs[key] = ns.lastOutput;
    }
    return { task: this.state.task, input: token.carriedOutput, outputs };
  }

  private finish(status: RunState["status"], reason?: string): void {
    this.state.status = status;
    this.state.finishReason = reason;
    this.emit({ type: "run_finished", status, reason } as RunEvent);
    this.checkpoint();
  }

  /**
   * Applies a completed node's transition choice: enforces loop limits and
   * spawns tokens at the targets. Returns false when the run must stop.
   */
  private applyTransition(token: TokenState, nodeKey: string, result: NodeResult): boolean {
    const node = this.node(nodeKey);
    if (node.type === "terminal") return true;
    const transition = node.transitions.find((t: Transition) => t.key === result.transition);
    if (!transition) {
      this.finish("failed", `node "${nodeKey}" returned unknown transition "${result.transition}"`);
      return false;
    }

    const countKey = `${nodeKey}:${transition.key}`;
    const count = (this.state.transitionCounts[countKey] ?? 0) + 1;
    this.state.transitionCounts[countKey] = count;
    if (transition.maxLoops !== undefined && count > transition.maxLoops) {
      this.finish(
        "stopped",
        `loop limit exceeded on ${countKey} (max ${transition.maxLoops})`,
      );
      return false;
    }

    const targets = transitionTargets(transition);
    this.emit({ type: "transition_taken", from: nodeKey, key: transition.key, to: targets } as RunEvent);

    this.state.tokens = this.state.tokens.filter((t) => t.id !== token.id);
    for (const target of targets) {
      this.state.tokens.push({
        id: `t${this.tokenCounter++}`,
        nodeKey: target,
        carriedOutput: result.output,
      });
    }
    return true;
  }

  private async executeToken(token: TokenState): Promise<NodeResult> {
    const nodeKey = token.nodeKey;
    const node = this.node(nodeKey);
    const nodeState = this.state.nodeStates[nodeKey]!;
    nodeState.attempts += 1;
    nodeState.status = "running";
    const attempt = nodeState.attempts;
    this.emit({ type: "node_started", nodeKey, attempt } as RunEvent);
    this.checkpoint();

    switch (node.type) {
      case "agent":
        return executeAgentNode(node, {
          cwd: this.opts.cwd,
          vars: this.vars(token),
          defaults: this.state.workflow.defaults,
          abortSignal: this.opts.abortSignal,
          onStream: (chunk) =>
            this.emit({ type: "node_stream", nodeKey, attempt, chunk } as RunEvent),
          onActivity: (activity) =>
            this.emit({ type: "node_activity", nodeKey, attempt, activity } as RunEvent),
        });
      case "script":
        return executeScriptNode(node, { cwd: this.opts.cwd, vars: this.vars(token) });
      case "human": {
        this.emit({ type: "human_waiting", nodeKey, message: node.message } as RunEvent);
        if (!this.opts.humanGate) throw new WaitingHumanSignal(nodeKey);
        const answer = await this.opts.humanGate(node, {
          runId: this.state.runId,
          nodeKey,
          message: node.message,
        });
        return {
          transition: answer.transition,
          output: answer.output ?? token.carriedOutput ?? "",
          usage: EMPTY_USAGE,
        };
      }
      case "join":
        // join tokens are merged in the main loop; executing one directly means
        // the merge already happened and only the continuation remains.
        return {
          transition: node.transitions[0]!.key,
          output: token.carriedOutput ?? "",
          usage: EMPTY_USAGE,
        };
      case "terminal":
        return { transition: "", output: token.carriedOutput ?? "", usage: EMPTY_USAGE };
    }
  }

  private recordCompletion(nodeKey: string, result: NodeResult): void {
    const nodeState = this.state.nodeStates[nodeKey]!;
    nodeState.status = "passed";
    nodeState.lastTransition = result.transition || undefined;
    nodeState.lastOutput = result.output;
    nodeState.usage = addUsage(nodeState.usage, result.usage);
    this.state.totalUsage = addUsage(this.state.totalUsage, result.usage);
    this.emit({
      type: "node_completed",
      nodeKey,
      attempt: nodeState.attempts,
      transition: result.transition,
      output: result.output,
      usage: result.usage,
    } as RunEvent);
    if (result.usage.costUsd > 0) {
      this.emit({ type: "cost_updated", totalUsage: this.state.totalUsage } as RunEvent);
    }
  }

  private recordFailure(nodeKey: string, error: unknown): void {
    const nodeState = this.state.nodeStates[nodeKey]!;
    nodeState.status = "failed";
    const message = error instanceof Error ? error.message : String(error);
    nodeState.lastError = message;
    if (error instanceof AgentNodeError) {
      nodeState.usage = addUsage(nodeState.usage, error.usage);
      this.state.totalUsage = addUsage(this.state.totalUsage, error.usage);
    }
    this.emit({ type: "node_failed", nodeKey, attempt: nodeState.attempts, error: message } as RunEvent);
  }

  /** Merges tokens parked at a join when every live token has arrived there. */
  private tryMergeJoin(): boolean {
    const tokens = this.state.tokens;
    if (tokens.length < 2) return false;
    const firstKey = tokens[0]!.nodeKey;
    if (this.node(firstKey).type !== "join") return false;
    if (!tokens.every((t) => t.nodeKey === firstKey)) return false;

    const mergedOutput = tokens
      .map((t) => t.carriedOutput)
      .filter((o): o is string => o !== undefined && o.length > 0)
      .join("\n\n---\n\n");
    this.state.tokens = [
      { id: `t${this.tokenCounter++}`, nodeKey: firstKey, carriedOutput: mergedOutput },
    ];
    return true;
  }

  async run(): Promise<RunState> {
    const state = this.state;
    if (state.status !== "running" && state.status !== "waiting_human") {
      return state;
    }
    state.status = "running";
    if (this.seq === 0) {
      this.emit({
        type: "run_started",
        workflowName: state.workflow.name,
        task: state.task,
      } as RunEvent);
    }

    try {
      while (true) {
        if (this.opts.abortSignal?.aborted) {
          this.finish("stopped", "aborted");
          return state;
        }

        // Terminal tokens complete and disappear.
        for (const token of [...state.tokens]) {
          if (this.node(token.nodeKey).type === "terminal") {
            const nodeState = state.nodeStates[token.nodeKey]!;
            if (nodeState.status !== "passed") {
              nodeState.status = "passed";
              nodeState.attempts += 1;
              nodeState.lastOutput = token.carriedOutput;
              this.emit({
                type: "node_completed",
                nodeKey: token.nodeKey,
                attempt: nodeState.attempts,
                transition: "",
                output: token.carriedOutput ?? "",
                usage: EMPTY_USAGE,
              } as RunEvent);
            }
            state.tokens = state.tokens.filter((t) => t.id !== token.id);
          }
        }

        if (state.tokens.length === 0) {
          this.finish("completed");
          return state;
        }

        this.tryMergeJoin();

        // Runnable = anything not parked at a join with siblings still working.
        const parkedAtJoin = state.tokens.filter(
          (t) => this.node(t.nodeKey).type === "join" && state.tokens.length > 1,
        );
        const runnable = state.tokens.filter((t) => !parkedAtJoin.includes(t));

        if (runnable.length === 0) {
          this.finish("failed", "deadlock: all tokens parked at joins with no runnable branch");
          return state;
        }

        const settled = await Promise.allSettled(
          runnable.map(async (token) => ({ token, result: await this.executeToken(token) })),
        );

        let waitingHuman = false;
        for (const outcome of settled) {
          if (outcome.status === "fulfilled") {
            const { token, result } = outcome.value;
            const node = this.node(token.nodeKey);
            if (node.type !== "terminal") {
              this.recordCompletion(token.nodeKey, result);
              if (!this.applyTransition(token, token.nodeKey, result)) return state;
            }
          } else if (outcome.reason instanceof WaitingHumanSignal) {
            waitingHuman = true;
            const nodeState = state.nodeStates[outcome.reason.nodeKey]!;
            nodeState.status = "waiting_human";
          } else {
            const failed = runnable[settled.indexOf(outcome)]!;
            this.recordFailure(failed.nodeKey, outcome.reason);
            this.finish("failed", `node "${failed.nodeKey}" failed`);
            return state;
          }
        }

        if (waitingHuman) {
          state.status = "waiting_human";
          this.checkpoint();
          return state;
        }

        this.checkpoint();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.finish("failed", message);
      return state;
    }
  }
}

class WaitingHumanSignal extends Error {
  constructor(readonly nodeKey: string) {
    super(`waiting for human at "${nodeKey}"`);
    this.name = "WaitingHumanSignal";
  }
}
