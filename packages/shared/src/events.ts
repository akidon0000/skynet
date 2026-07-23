import type { Workflow } from "./workflow.js";

export type RunStatus = "running" | "waiting_human" | "completed" | "failed" | "stopped";

export type NodeStatus = "pending" | "running" | "waiting_human" | "passed" | "failed";

export interface NodeUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
}

export const EMPTY_USAGE: NodeUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0,
};

export function addUsage(a: NodeUsage, b: NodeUsage): NodeUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    costUsd: a.costUsd + b.costUsd,
  };
}

interface EventBase {
  runId: string;
  seq: number;
  ts: string;
}

export type RunEvent = EventBase &
  (
    | { type: "run_started"; workflowName: string; task: string }
    | { type: "node_started"; nodeKey: string; attempt: number }
    | { type: "node_stream"; nodeKey: string; attempt: number; chunk: string }
    | { type: "node_activity"; nodeKey: string; attempt: number; activity: string }
    | {
        type: "node_completed";
        nodeKey: string;
        attempt: number;
        transition: string;
        output: string;
        usage: NodeUsage;
      }
    | { type: "node_failed"; nodeKey: string; attempt: number; error: string }
    | { type: "transition_taken"; from: string; key: string; to: string[] }
    | { type: "human_waiting"; nodeKey: string; message?: string }
    | { type: "cost_updated"; totalUsage: NodeUsage }
    | { type: "run_finished"; status: RunStatus; reason?: string }
  );

export interface NodeRunState {
  status: NodeStatus;
  attempts: number;
  lastTransition?: string;
  lastOutput?: string;
  lastError?: string;
  usage: NodeUsage;
}

/** A token is an active position in the graph (multiple when fanned out). */
export interface TokenState {
  id: string;
  nodeKey: string;
  /** Output of the node that transitioned into this position. */
  carriedOutput?: string;
}

export interface RunState {
  runId: string;
  task: string;
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
  workflow: Workflow;
  nodeStates: Record<string, NodeRunState>;
  /** Count per `${nodeKey}:${transitionKey}` for loop limits. */
  transitionCounts: Record<string, number>;
  tokens: TokenState[];
  totalUsage: NodeUsage;
  finishReason?: string;
}

export interface RunSummary {
  runId: string;
  workflowName: string;
  task: string;
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
  totalUsage: NodeUsage;
}

/** USD per million tokens. Used as fallback when the SDK doesn't report cost. */
export const MODEL_PRICING: Record<
  string,
  { input: number; output: number; cacheRead: number; cacheWrite: number }
> = {
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-sonnet-5": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
};

export function estimateCostUsd(model: string, usage: Omit<NodeUsage, "costUsd">): number {
  // 日付サフィックス付き model id（claude-haiku-4-5-20251001 等）は前方一致で解決。
  const pricing =
    MODEL_PRICING[model] ??
    Object.entries(MODEL_PRICING).find(([key]) => model.startsWith(key))?.[1];
  if (!pricing) return 0;
  return (
    (usage.inputTokens * pricing.input +
      usage.outputTokens * pricing.output +
      usage.cacheReadTokens * pricing.cacheRead +
      usage.cacheWriteTokens * pricing.cacheWrite) /
    1_000_000
  );
}
