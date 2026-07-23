export interface TemplateVars {
  task: string;
  /** Output carried by the transition that entered this node. */
  input?: string;
  /** Last output per completed node key. */
  outputs: Record<string, string>;
}

/**
 * Minimal mustache-like substitution: {{task}}, {{input}}, {{outputs.<node>}}.
 * Unknown placeholders are left as-is so mistakes stay visible in prompts.
 */
export function renderTemplate(template: string, vars: TemplateVars): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, path: string) => {
    if (path === "task") return vars.task;
    if (path === "input") return vars.input ?? "";
    if (path.startsWith("outputs.")) {
      const key = path.slice("outputs.".length);
      return vars.outputs[key] ?? match;
    }
    return match;
  });
}
