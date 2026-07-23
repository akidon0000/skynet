import { useMemo } from "react";
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  transitionTargets,
  type NodeStatus,
  type RunEvent,
  type RunState,
} from "@skynet/shared";
import { layoutWorkflow } from "./layout.js";

const STATUS_COLORS: Record<NodeStatus, string> = {
  pending: "#4b5263",
  running: "#38bdf8",
  waiting_human: "#fbbf24",
  passed: "#34d399",
  failed: "#f87171",
};

const STATUS_LABELS: Record<NodeStatus, string> = {
  pending: "待機",
  running: "実行中",
  waiting_human: "承認待ち",
  passed: "PASS",
  failed: "FAIL",
};

interface GraphNodeData extends Record<string, unknown> {
  label: string;
  nodeType: string;
  status: NodeStatus;
  attempts: number;
  costUsd: number;
  activity?: string;
  selected: boolean;
}

type GraphNode = Node<GraphNodeData, "skynet">;

function SkynetNode({ data }: NodeProps<GraphNode>) {
  const color = STATUS_COLORS[data.status];
  return (
    <div
      className={`sk-node sk-node-${data.status}${data.selected ? " sk-node-selected" : ""}`}
      style={{ borderColor: color }}
    >
      <Handle type="target" position={Position.Left} />
      <div className="sk-node-head">
        <span className="sk-node-dot" style={{ background: color }} />
        <span className="sk-node-title">{data.label}</span>
        <span className="sk-node-type">{data.nodeType}</span>
      </div>
      <div className="sk-node-meta">
        <span style={{ color }}>{STATUS_LABELS[data.status]}</span>
        {data.attempts > 1 && <span className="sk-node-loops">×{data.attempts}</span>}
        {data.costUsd > 0 && <span>${data.costUsd.toFixed(4)}</span>}
      </div>
      {data.status === "running" && data.activity && (
        <div className="sk-node-activity">{data.activity}</div>
      )}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { skynet: SkynetNode };

export interface WorkflowGraphProps {
  run: RunState;
  events: RunEvent[];
  selectedNode: string | null;
  onSelectNode: (key: string | null) => void;
}

export function WorkflowGraph({ run, events, selectedNode, onSelectNode }: WorkflowGraphProps) {
  const positions = useMemo(() => layoutWorkflow(run.workflow), [run.workflow]);

  const latestActivity = useMemo(() => {
    const map = new Map<string, string>();
    for (const event of events) {
      if (event.type === "node_activity") map.set(event.nodeKey, event.activity);
      if (event.type === "node_started") map.delete(event.nodeKey);
    }
    return map;
  }, [events]);

  const lastTransition = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const event = events[i];
      if (event && event.type === "transition_taken") return event;
    }
    return null;
  }, [events]);

  const nodes: GraphNode[] = Object.entries(run.workflow.nodes).map(([key, node]) => {
    const nodeState = run.nodeStates[key];
    return {
      id: key,
      type: "skynet",
      position: positions[key] ?? { x: 0, y: 0 },
      data: {
        label: node.name ?? key,
        nodeType: node.type,
        status: nodeState?.status ?? "pending",
        attempts: nodeState?.attempts ?? 0,
        costUsd: nodeState?.usage.costUsd ?? 0,
        activity: latestActivity.get(key),
        selected: selectedNode === key,
      },
    };
  });

  const takenCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const event of events) {
      if (event.type !== "transition_taken") continue;
      for (const to of event.to) {
        const id = `${event.from}:${event.key}:${to}`;
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    return counts;
  }, [events]);

  const edges: Edge[] = [];
  for (const [key, node] of Object.entries(run.workflow.nodes)) {
    if (node.type === "terminal") continue;
    for (const t of node.transitions) {
      for (const target of transitionTargets(t)) {
        const id = `${key}:${t.key}:${target}`;
        const taken = takenCounts.get(id) ?? 0;
        const isLatest =
          lastTransition !== null &&
          lastTransition.from === key &&
          lastTransition.key === t.key &&
          lastTransition.to.includes(target);
        edges.push({
          id,
          source: key,
          target,
          label: taken > 1 ? `${t.key} ×${taken}` : t.key,
          animated: isLatest && run.status === "running",
          style: {
            stroke: taken > 0 ? "#7dd3fc" : "#3a3f4b",
            strokeWidth: isLatest ? 2.5 : taken > 0 ? 2 : 1.2,
          },
          labelStyle: { fill: taken > 0 ? "#bae6fd" : "#8b93a7", fontSize: 11 },
          labelBgStyle: { fill: "#171a21", fillOpacity: 0.85 },
        });
      }
    }
  }

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      fitView
      proOptions={{ hideAttribution: true }}
      onNodeClick={(_, node) => onSelectNode(node.id)}
      onPaneClick={() => onSelectNode(null)}
      nodesDraggable
      nodesConnectable={false}
      colorMode="dark"
    >
      <Background color="#232733" gap={24} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}
