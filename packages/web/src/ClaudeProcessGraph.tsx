import { useMemo, useState } from "react";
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
  addUsage,
  EMPTY_USAGE,
  type ClaudeEntry,
  type ClaudeSessionDetail,
  type NodeUsage,
} from "@skynet/shared";
import { ClaudeEntryRow } from "./ClaudeSessionView.js";
import { clip, fmtCost, fmtTokens } from "./format.js";

/**
 * プロセスグラフ: エージェントの作業過程を可視化する。
 * 左のスパイン = ターン（プロンプト）の連なり。選択したターン（既定は最新）を
 * 右側に展開し、💭 思考 → 🔧 ツール群 → 📝 応答 のステップチェーンと
 * 🤖 subagent 起動（Task ツール）の分岐を表示する。
 */

const AGENT_TOOLS = new Set(["Task", "Agent"]);

interface Step {
  kind: "thinking" | "tools" | "text" | "agent";
  label: string;
  detail?: string;
  entries: ClaudeEntry[];
}

interface TurnProc {
  index: number;
  prompt: string;
  usage: NodeUsage;
  toolTotal: number;
  thinkingCount: number;
  steps: Step[];
  /** メインチェーンのステップ index → そこから分岐する agent ステップ群 */
  branches: Map<number, Step[]>;
}

function segmentTurns(entries: ClaudeEntry[]): TurnProc[] {
  const turns: TurnProc[] = [];
  const newTurn = (prompt: string): TurnProc => {
    const turn: TurnProc = {
      index: turns.length,
      prompt,
      usage: { ...EMPTY_USAGE },
      toolTotal: 0,
      thinkingCount: 0,
      steps: [],
      branches: new Map(),
    };
    turns.push(turn);
    return turn;
  };

  let current: TurnProc | undefined;
  let toolGroup: { counts: Map<string, number>; entries: ClaudeEntry[] } | null = null;

  const flushTools = (turn: TurnProc) => {
    if (!toolGroup) return;
    const breakdown = [...toolGroup.counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name, count]) => (count > 1 ? `${name}×${count}` : name))
      .join(" · ");
    const last = toolGroup.entries.at(-1)!;
    turn.steps.push({
      kind: "tools",
      label: breakdown,
      detail: last.tool ? clip(`${last.tool.name} ${last.tool.detail}`, 60) : undefined,
      entries: toolGroup.entries,
    });
    toolGroup = null;
  };

  for (const entry of entries) {
    if (entry.sidechain) continue;
    if (entry.kind === "user") {
      if (current) flushTools(current);
      current = newTurn(entry.text ?? "");
      continue;
    }
    current ??= newTurn("（履歴の途中から）");
    if (entry.kind === "meta" && entry.meta) {
      current.usage = addUsage(current.usage, entry.meta.usage);
      continue;
    }
    if (entry.kind === "thinking") {
      flushTools(current);
      current.thinkingCount += 1;
      current.steps.push({ kind: "thinking", label: clip(entry.text ?? "", 80), entries: [entry] });
      continue;
    }
    if (entry.kind === "text") {
      flushTools(current);
      current.steps.push({ kind: "text", label: clip(entry.text ?? "", 80), entries: [entry] });
      continue;
    }
    if (entry.kind === "tool" && entry.tool) {
      current.toolTotal += 1;
      if (AGENT_TOOLS.has(entry.tool.name)) {
        // subagent 起動: 直前のメインステップから分岐させる
        flushTools(current);
        const from = current.steps.length - 1;
        const list = current.branches.get(from) ?? [];
        list.push({ kind: "agent", label: clip(entry.tool.detail, 60), entries: [entry] });
        current.branches.set(from, list);
        continue;
      }
      toolGroup ??= { counts: new Map(), entries: [] };
      toolGroup.counts.set(entry.tool.name, (toolGroup.counts.get(entry.tool.name) ?? 0) + 1);
      toolGroup.entries.push(entry);
    }
  }
  if (current) flushTools(current);
  return turns;
}

const STEP_ICONS: Record<Step["kind"], string> = {
  thinking: "💭",
  tools: "🔧",
  text: "📝",
  agent: "🤖",
};

const STEP_COLORS: Record<Step["kind"], string> = {
  thinking: "#8b93a7",
  tools: "#38bdf8",
  text: "#34d399",
  agent: "#fbbf24",
};

interface TurnNodeData extends Record<string, unknown> {
  turn: TurnProc;
  active: boolean;
  selected: boolean;
}

type TurnNode = Node<TurnNodeData, "cturn">;

function ClaudeTurnNode({ data }: NodeProps<TurnNode>) {
  const { turn, active, selected } = data;
  const color = active ? "#38bdf8" : "#34d399";
  return (
    <div
      className={`sk-node sk-cnode${active ? " sk-node-running" : ""}${selected ? " sk-node-selected" : ""}`}
      style={{ borderColor: color }}
    >
      <Handle type="target" position={Position.Top} />
      <div className="sk-node-head">
        <span className="sk-node-dot" style={{ background: color }} />
        <span className="sk-node-title">
          #{turn.index + 1} {clip(turn.prompt, 40)}
        </span>
      </div>
      <div className="sk-node-meta">
        <span>💭 {turn.thinkingCount}</span>
        <span>🔧 {turn.toolTotal}</span>
        <span>
          {turn.usage.costUsd > 0
            ? fmtCost(turn.usage.costUsd)
            : `out ${fmtTokens(turn.usage.outputTokens)}`}
        </span>
      </div>
      <Handle type="source" position={Position.Bottom} />
      <Handle type="source" position={Position.Right} id="side" />
    </div>
  );
}

interface StepNodeData extends Record<string, unknown> {
  step: Step;
  active: boolean;
  selected: boolean;
}

type StepNode = Node<StepNodeData, "cstep">;

function ClaudeStepNode({ data }: NodeProps<StepNode>) {
  const { step, active, selected } = data;
  const color = active ? "#38bdf8" : STEP_COLORS[step.kind];
  return (
    <div
      className={`sk-node sk-snode sk-snode-${step.kind}${active ? " sk-node-running" : ""}${selected ? " sk-node-selected" : ""}`}
      style={{ borderColor: color }}
    >
      <Handle type="target" position={step.kind === "agent" ? Position.Left : Position.Top} />
      <div className="sk-snode-label">
        {STEP_ICONS[step.kind]} {step.label || "…"}
      </div>
      {step.detail && <div className="sk-node-activity">{step.detail}</div>}
      {step.kind !== "agent" && <Handle type="source" position={Position.Bottom} />}
      <Handle type="source" position={Position.Right} id="side" />
    </div>
  );
}

const nodeTypes = { cturn: ClaudeTurnNode, cstep: ClaudeStepNode };

const SPINE_ROW = 150;
const STEP_X = 380;
const AGENT_X = STEP_X + 330;
const STEP_ROW = 100;

function StepPanel({ step }: { step: Step }) {
  return (
    <aside className="sk-panel">
      <h2>
        {STEP_ICONS[step.kind]} {step.kind}
      </h2>
      <div className="sk-panel-feed">
        {step.entries.map((entry) => (
          <ClaudeEntryRow key={entry.seq} entry={entry} />
        ))}
      </div>
    </aside>
  );
}

export function ClaudeProcessGraph({ detail }: { detail: ClaudeSessionDetail }) {
  const turns = useMemo(() => segmentTurns(detail.entries), [detail.entries]);
  const [selectedTurn, setSelectedTurn] = useState<number | null>(null);
  const [selectedStep, setSelectedStep] = useState<string | null>(null);
  const active = detail.summary.active;

  if (turns.length === 0) {
    return <div className="sk-dim sk-empty">まだ会話がありません</div>;
  }

  const expandedIndex = Math.min(selectedTurn ?? turns.length - 1, turns.length - 1);
  const expanded = turns[expandedIndex]!;
  const expandedIsLast = expandedIndex === turns.length - 1;

  const nodes: Node[] = [];
  const edges: Edge[] = [];

  // --- スパイン: ターンの縦チェーン ---
  for (const turn of turns) {
    const isLast = turn.index === turns.length - 1;
    nodes.push({
      id: `t${turn.index}`,
      type: "cturn",
      position: { x: 0, y: turn.index * SPINE_ROW },
      data: {
        turn,
        active: active && isLast,
        selected: expandedIndex === turn.index,
      },
    } satisfies TurnNode);
    if (turn.index > 0) {
      edges.push({
        id: `e${turn.index}`,
        source: `t${turn.index - 1}`,
        target: `t${turn.index}`,
        style: { stroke: "#3a3f4b", strokeWidth: 1.5 },
      });
    }
  }

  // --- 展開したターンのステップチェーン + agent 分岐 ---
  const baseY = expandedIndex * SPINE_ROW;
  let lastMainId = `t${expandedIndex}`;
  expanded.steps.forEach((step, i) => {
    const id = `s${i}`;
    const isLastStep = i === expanded.steps.length - 1 && !expanded.branches.get(i)?.length;
    nodes.push({
      id,
      type: "cstep",
      position: { x: STEP_X, y: baseY + i * STEP_ROW },
      data: {
        step,
        active: active && expandedIsLast && isLastStep,
        selected: selectedStep === id,
      },
    } satisfies StepNode);
    edges.push({
      id: `es${i}`,
      source: lastMainId,
      sourceHandle: i === 0 ? "side" : undefined,
      target: id,
      animated: active && expandedIsLast && isLastStep,
      style: { stroke: "#5b6273", strokeWidth: 1.5 },
    });
    lastMainId = id;

    const branchSteps = expanded.branches.get(i) ?? [];
    branchSteps.forEach((agentStep, j) => {
      const agentId = `s${i}a${j}`;
      const isLastAgent = i === expanded.steps.length - 1 && j === branchSteps.length - 1;
      nodes.push({
        id: agentId,
        type: "cstep",
        position: { x: AGENT_X, y: baseY + i * STEP_ROW + j * 80 },
        data: {
          step: agentStep,
          active: active && expandedIsLast && isLastAgent,
          selected: selectedStep === agentId,
        },
      } satisfies StepNode);
      edges.push({
        id: `ea${i}-${j}`,
        source: id,
        sourceHandle: "side",
        target: agentId,
        animated: active && expandedIsLast && isLastAgent,
        style: { stroke: "#fbbf24", strokeWidth: 1.5, strokeDasharray: "5 4" },
      });
    });
  });

  // 分岐がステップ -1（プロンプト直後）に付く場合はターンノードから引く
  const preBranches = expanded.branches.get(-1) ?? [];
  preBranches.forEach((agentStep, j) => {
    const agentId = `pre-a${j}`;
    nodes.push({
      id: agentId,
      type: "cstep",
      position: { x: AGENT_X, y: baseY + j * 80 },
      data: { step: agentStep, active: false, selected: selectedStep === agentId },
    } satisfies StepNode);
    edges.push({
      id: `epre-${j}`,
      source: `t${expandedIndex}`,
      sourceHandle: "side",
      target: agentId,
      style: { stroke: "#fbbf24", strokeWidth: 1.5, strokeDasharray: "5 4" },
    });
  });

  const allSteps = new Map<string, Step>();
  expanded.steps.forEach((step, i) => {
    allSteps.set(`s${i}`, step);
    (expanded.branches.get(i) ?? []).forEach((a, j) => allSteps.set(`s${i}a${j}`, a));
  });
  preBranches.forEach((a, j) => allSteps.set(`pre-a${j}`, a));
  const panelStep = selectedStep ? allSteps.get(selectedStep) : undefined;

  return (
    <div className="sk-claude-graph">
      <div className="sk-claude-graph-canvas">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{
            // 「今やっていること」= チェーン末尾にフォーカスして開く（履歴は上へパン）
            padding: 0.4,
            maxZoom: 0.75,
            nodes: [{ id: lastMainId }],
          }}
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_, node) => {
            if (node.id.startsWith("t")) {
              setSelectedTurn(Number(node.id.slice(1)));
              setSelectedStep(null);
            } else {
              setSelectedStep(node.id);
            }
          }}
          onPaneClick={() => setSelectedStep(null)}
          nodesDraggable
          nodesConnectable={false}
          colorMode="dark"
        >
          <Background color="#232733" gap={24} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      {panelStep && <StepPanel step={panelStep} />}
    </div>
  );
}
