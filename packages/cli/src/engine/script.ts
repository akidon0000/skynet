import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { EMPTY_USAGE, type ScriptNode } from "@skynet/shared";
import { renderTemplate, type TemplateVars } from "./template.js";
import type { NodeResult } from "./agent.js";

const execFileAsync = promisify(execFile);

/**
 * Runs the command via a shell. The script chooses its transition by printing
 * JSON `{"transition": "<key>", "output": "..."}` as the last stdout line.
 * A single-transition node may print anything; stdout becomes the output.
 * A non-zero exit fails the node.
 */
export async function executeScriptNode(
  node: ScriptNode,
  ctx: { cwd: string; vars: TemplateVars },
): Promise<NodeResult> {
  const command = renderTemplate(node.command, ctx.vars);
  const { stdout } = await execFileAsync("/bin/bash", ["-c", command], {
    cwd: ctx.cwd,
    maxBuffer: 10 * 1024 * 1024,
    env: { ...process.env, SKYNET_TASK: ctx.vars.task, SKYNET_INPUT: ctx.vars.input ?? "" },
  });

  const trimmed = stdout.trim();
  const lastLine = trimmed.split("\n").at(-1) ?? "";
  const keys = new Set(node.transitions.map((t) => t.key));

  try {
    const parsed = JSON.parse(lastLine) as { transition?: string; output?: string };
    if (typeof parsed.transition === "string" && keys.has(parsed.transition)) {
      return {
        transition: parsed.transition,
        output: parsed.output ?? trimmed,
        usage: EMPTY_USAGE,
      };
    }
  } catch {
    // fall through to single-transition handling
  }

  if (node.transitions.length === 1) {
    return { transition: node.transitions[0]!.key, output: trimmed, usage: EMPTY_USAGE };
  }
  throw new Error(
    `script did not choose a transition; print JSON {"transition": <${[...keys].join(" | ")}>} as the last stdout line`,
  );
}
