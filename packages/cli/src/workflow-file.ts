import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { validateWorkflow, workflowSchema, type Workflow } from "@skynet/shared";

export function loadWorkflowFile(path: string): Workflow {
  const raw = parse(readFileSync(path, "utf8"));
  const parsed = workflowSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new Error(`invalid workflow file ${path}:\n${issues}`);
  }
  const problems = validateWorkflow(parsed.data);
  if (problems.length > 0) {
    throw new Error(`invalid workflow ${path}:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  return parsed.data;
}
