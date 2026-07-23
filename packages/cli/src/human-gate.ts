import { createInterface } from "node:readline/promises";
import pc from "picocolors";
import type { HumanGate } from "./engine/runner.js";

/** Interactive gate: lists the node's transitions and asks on stdin. */
export const terminalHumanGate: HumanGate = async (node, ctx) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log(pc.yellow(`\n⏸ 承認ゲート: ${node.name ?? ctx.nodeKey}`));
    if (ctx.message) console.log(`  ${ctx.message}`);
    node.transitions.forEach((t, i) => {
      console.log(`  ${i + 1}) ${t.key}${t.description ? pc.dim(` — ${t.description}`) : ""}`);
    });
    while (true) {
      const answer = (await rl.question("選択 (番号 or キー): ")).trim();
      const byIndex = node.transitions[Number(answer) - 1];
      const byKey = node.transitions.find((t) => t.key === answer);
      const chosen = byKey ?? byIndex;
      if (chosen) return { transition: chosen.key };
      console.log(pc.red("無効な選択です"));
    }
  } finally {
    rl.close();
  }
};
