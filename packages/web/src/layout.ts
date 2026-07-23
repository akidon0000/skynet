import { transitionTargets, type Workflow } from "@skynet/shared";

export interface NodePosition {
  x: number;
  y: number;
}

const COLUMN_WIDTH = 300;
const ROW_HEIGHT = 160;

/**
 * Layered layout: BFS depth from the start node becomes the column, so the
 * pipeline reads left to right. Loop-back edges don't extend depth.
 */
export function layoutWorkflow(workflow: Workflow): Record<string, NodePosition> {
  const depths = new Map<string, number>([[workflow.start, 0]]);
  const queue = [workflow.start];
  while (queue.length > 0) {
    const key = queue.shift()!;
    const node = workflow.nodes[key];
    if (!node || node.type === "terminal") continue;
    const nextDepth = depths.get(key)! + 1;
    for (const t of node.transitions) {
      for (const target of transitionTargets(t)) {
        if (!depths.has(target)) {
          depths.set(target, nextDepth);
          queue.push(target);
        }
      }
    }
  }
  // Unreachable nodes still get a slot at the end.
  let maxDepth = Math.max(0, ...depths.values());
  for (const key of Object.keys(workflow.nodes)) {
    if (!depths.has(key)) depths.set(key, ++maxDepth);
  }

  const perColumn = new Map<number, number>();
  const positions: Record<string, NodePosition> = {};
  for (const key of Object.keys(workflow.nodes)) {
    const depth = depths.get(key)!;
    const row = perColumn.get(depth) ?? 0;
    perColumn.set(depth, row + 1);
    positions[key] = { x: depth * COLUMN_WIDTH, y: row * ROW_HEIGHT };
  }
  return positions;
}
