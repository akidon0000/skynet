import pc from "picocolors";
import type { RunEvent } from "@skynet/shared";

function money(usd: number): string {
  return `$${usd.toFixed(4)}`;
}

/** Renders run events as terminal progress lines. */
export function reportEvent(event: RunEvent): void {
  switch (event.type) {
    case "run_started":
      console.log(pc.bold(`▶ ${event.runId}`), pc.dim(`workflow=${event.workflowName}`));
      console.log(pc.dim(`  task: ${event.task}`));
      break;
    case "node_started":
      console.log(pc.cyan(`● ${event.nodeKey}`), pc.dim(`attempt ${event.attempt}`));
      break;
    case "node_activity":
      console.log(pc.dim(`  ⚙ ${event.activity}`));
      break;
    case "node_stream": {
      const text = event.chunk.trim();
      if (text) console.log(pc.dim(`  ${text.split("\n").join("\n  ")}`));
      break;
    }
    case "node_completed":
      console.log(
        pc.green(`✓ ${event.nodeKey}`),
        event.transition ? pc.bold(`→ ${event.transition}`) : "",
        event.usage.costUsd > 0 ? pc.dim(money(event.usage.costUsd)) : "",
      );
      break;
    case "node_failed":
      console.log(pc.red(`✗ ${event.nodeKey}: ${event.error}`));
      break;
    case "transition_taken":
      break; // already visible via node_completed
    case "human_waiting":
      console.log(pc.yellow(`⏸ ${event.nodeKey} は人間の判断待ちです`));
      break;
    case "cost_updated":
      break; // summarized at the end
    case "run_finished": {
      const color =
        event.status === "completed" ? pc.green : event.status === "stopped" ? pc.yellow : pc.red;
      console.log(color(pc.bold(`■ run ${event.status}`)), event.reason ? pc.dim(event.reason) : "");
      break;
    }
  }
}
