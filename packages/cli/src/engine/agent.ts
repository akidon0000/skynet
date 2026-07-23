import { query } from "@anthropic-ai/claude-agent-sdk";
import {
  estimateCostUsd,
  type AgentNode,
  type NodeUsage,
  type Workflow,
} from "@skynet/shared";
import { renderTemplate, type TemplateVars } from "./template.js";

export interface NodeResult {
  transition: string;
  output: string;
  usage: NodeUsage;
}

export interface AgentExecutionContext {
  cwd: string;
  vars: TemplateVars;
  defaults: Workflow["defaults"];
  /** Free-form progress line, e.g. "Bash: pnpm test" or streamed text. */
  onActivity: (activity: string) => void;
  onStream: (chunk: string) => void;
  abortSignal?: AbortSignal;
}

interface StructuredChoice {
  transition: string;
  output: string;
}

function transitionInstructions(node: AgentNode): string {
  const lines = node.transitions.map(
    (t) => `- "${t.key}"${t.description ? `: ${t.description}` : ""}`,
  );
  return [
    "",
    "## 完了時の遷移選択",
    "作業が終わったら、次の transition から必ず 1 つ選び、structured output の `transition` に設定してください。",
    "`output` には次のノードに引き継ぐ成果物・結論を過不足なく書いてください。",
    ...lines,
  ].join("\n");
}

function summarizeToolInput(input: unknown): string {
  const text = JSON.stringify(input) ?? "";
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

export async function executeAgentNode(
  node: AgentNode,
  ctx: AgentExecutionContext,
): Promise<NodeResult> {
  const model = node.model ?? ctx.defaults.model;
  const prompt = renderTemplate(node.prompt, ctx.vars) + transitionInstructions(node);

  const schema = {
    type: "object",
    properties: {
      transition: {
        type: "string",
        enum: node.transitions.map((t) => t.key),
        description: "選択する遷移キー",
      },
      output: {
        type: "string",
        description: "次のノードへ引き継ぐ成果物・結論",
      },
    },
    required: ["transition", "output"],
    additionalProperties: false,
  };

  const abortController = new AbortController();
  if (ctx.abortSignal) {
    ctx.abortSignal.addEventListener("abort", () => abortController.abort(), { once: true });
  }

  const q = query({
    prompt,
    options: {
      model,
      systemPrompt: node.systemPrompt,
      maxTurns: node.maxTurns ?? ctx.defaults.maxTurns,
      cwd: ctx.cwd,
      // `tools` restricts the base tool set; `allowedTools` alone only
      // auto-approves and would leave every other tool usable under
      // bypassPermissions.
      tools: node.allowedTools ?? ctx.defaults.allowedTools,
      allowedTools: node.allowedTools ?? ctx.defaults.allowedTools,
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      persistSession: false,
      outputFormat: { type: "json_schema", schema },
      abortController,
    },
  });

  for await (const message of q) {
    if (message.type === "assistant") {
      for (const block of message.message.content) {
        if (block.type === "text" && block.text.trim().length > 0) {
          ctx.onStream(block.text);
        } else if (block.type === "tool_use") {
          ctx.onActivity(`${block.name} ${summarizeToolInput(block.input)}`);
        }
      }
    } else if (message.type === "result") {
      const rawUsage = message.usage;
      const usageBase = {
        inputTokens: rawUsage.input_tokens ?? 0,
        outputTokens: rawUsage.output_tokens ?? 0,
        cacheReadTokens: rawUsage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: rawUsage.cache_creation_input_tokens ?? 0,
      };
      const usage: NodeUsage = {
        ...usageBase,
        costUsd: message.total_cost_usd || estimateCostUsd(model, usageBase),
      };

      if (message.subtype !== "success") {
        const detail = "errors" in message && message.errors.length > 0 ? `: ${message.errors.join("; ")}` : "";
        throw new AgentNodeError(`agent execution failed (${message.subtype})${detail}`, usage);
      }

      const choice = parseChoice(message.structured_output, message.result, node);
      return { ...choice, usage };
    }
  }

  throw new Error("agent query ended without a result message");
}

export class AgentNodeError extends Error {
  constructor(
    message: string,
    readonly usage: NodeUsage,
  ) {
    super(message);
    this.name = "AgentNodeError";
  }
}

function parseChoice(
  structured: unknown,
  fallbackText: string,
  node: AgentNode,
): StructuredChoice {
  const keys = new Set(node.transitions.map((t) => t.key));
  if (
    structured &&
    typeof structured === "object" &&
    "transition" in structured &&
    typeof (structured as StructuredChoice).transition === "string" &&
    keys.has((structured as StructuredChoice).transition)
  ) {
    const choice = structured as StructuredChoice;
    return { transition: choice.transition, output: choice.output ?? fallbackText };
  }
  // Fallback: single-transition nodes don't actually need a choice.
  if (node.transitions.length === 1) {
    return { transition: node.transitions[0]!.key, output: fallbackText };
  }
  throw new Error(
    `agent did not return a valid transition (expected one of: ${[...keys].join(", ")})`,
  );
}
