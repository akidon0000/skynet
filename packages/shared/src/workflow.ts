import { z } from "zod";

export const DEFAULT_MODEL = "claude-haiku-4-5";

/**
 * A transition is a choice the node makes when it completes.
 * `description` is model-facing: it tells the agent when to choose this key.
 * `to` with multiple targets fans out into parallel branches.
 */
export const transitionSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]+$/, "transition key must be lower_snake_case"),
  description: z.string().optional(),
  to: z.union([z.string(), z.array(z.string()).min(1)]),
  maxLoops: z.number().int().positive().optional(),
});

export const agentNodeSchema = z.object({
  type: z.literal("agent"),
  name: z.string().optional(),
  model: z.string().optional(),
  systemPrompt: z.string().optional(),
  prompt: z.string(),
  allowedTools: z.array(z.string()).optional(),
  maxTurns: z.number().int().positive().optional(),
  transitions: z.array(transitionSchema).min(1),
});

export const scriptNodeSchema = z.object({
  type: z.literal("script"),
  name: z.string().optional(),
  command: z.string(),
  transitions: z.array(transitionSchema).min(1),
});

export const humanNodeSchema = z.object({
  type: z.literal("human"),
  name: z.string().optional(),
  message: z.string().optional(),
  transitions: z.array(transitionSchema).min(1),
});

export const joinNodeSchema = z.object({
  type: z.literal("join"),
  name: z.string().optional(),
  transitions: z.array(transitionSchema).length(1),
});

export const terminalNodeSchema = z.object({
  type: z.literal("terminal"),
  name: z.string().optional(),
});

export const nodeSchema = z.discriminatedUnion("type", [
  agentNodeSchema,
  scriptNodeSchema,
  humanNodeSchema,
  joinNodeSchema,
  terminalNodeSchema,
]);

export const workflowSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  defaults: z
    .object({
      model: z.string().default(DEFAULT_MODEL),
      maxTurns: z.number().int().positive().default(30),
      allowedTools: z.array(z.string()).optional(),
    })
    .prefault({}),
  start: z.string(),
  nodes: z.record(z.string(), nodeSchema),
});

export type Transition = z.infer<typeof transitionSchema>;
export type AgentNode = z.infer<typeof agentNodeSchema>;
export type ScriptNode = z.infer<typeof scriptNodeSchema>;
export type HumanNode = z.infer<typeof humanNodeSchema>;
export type JoinNode = z.infer<typeof joinNodeSchema>;
export type TerminalNode = z.infer<typeof terminalNodeSchema>;
export type WorkflowNode = z.infer<typeof nodeSchema>;
export type Workflow = z.infer<typeof workflowSchema>;

export function transitionTargets(t: Transition): string[] {
  return Array.isArray(t.to) ? t.to : [t.to];
}

/**
 * Structural checks that zod alone can't express.
 * Returns a list of problems; empty means the workflow is valid.
 */
export function validateWorkflow(workflow: Workflow): string[] {
  const problems: string[] = [];
  const nodeKeys = new Set(Object.keys(workflow.nodes));

  if (!nodeKeys.has(workflow.start)) {
    problems.push(`start node "${workflow.start}" does not exist`);
  }

  let hasTerminal = false;
  for (const [key, node] of Object.entries(workflow.nodes)) {
    if (node.type === "terminal") {
      hasTerminal = true;
      continue;
    }
    for (const t of node.transitions) {
      for (const target of transitionTargets(t)) {
        if (!nodeKeys.has(target)) {
          problems.push(`node "${key}" transition "${t.key}" targets missing node "${target}"`);
        }
      }
    }
    const keys = node.transitions.map((t) => t.key);
    const dup = keys.find((k, i) => keys.indexOf(k) !== i);
    if (dup) problems.push(`node "${key}" has duplicate transition key "${dup}"`);
  }

  if (!hasTerminal) problems.push("workflow has no terminal node");
  return problems;
}
