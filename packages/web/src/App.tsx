import { useEffect, useState } from "react";
import type { RunSummary } from "@skynet/shared";
import { useRun, useRuns } from "./hooks.js";
import { WorkflowGraph } from "./WorkflowGraph.js";
import { NodePanel } from "./NodePanel.js";

function elapsed(from: string, to: string): string {
  const ms = new Date(to).getTime() - new Date(from).getTime();
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m${seconds % 60}s` : `${seconds}s`;
}

function RunListItem({
  run,
  selected,
  onSelect,
}: {
  run: RunSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button className={`sk-run${selected ? " sk-run-selected" : ""}`} onClick={onSelect}>
      <div className="sk-run-row">
        <span className={`sk-chip sk-chip-${run.status}`}>{run.status}</span>
        <span className="sk-dim">${run.totalUsage.costUsd.toFixed(4)}</span>
      </div>
      <div className="sk-run-task">{run.task}</div>
      <div className="sk-dim sk-run-id">{run.runId}</div>
    </button>
  );
}

export function App() {
  const runs = useRuns();
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const { state, events } = useRun(selectedRunId);

  useEffect(() => {
    if (!selectedRunId && runs.length > 0) setSelectedRunId(runs[0]!.runId);
  }, [runs, selectedRunId]);

  return (
    <div className="sk-app">
      <header className="sk-header">
        <span className="sk-logo">⚡ skynet</span>
        {state && (
          <>
            <span className={`sk-chip sk-chip-${state.status}`}>{state.status}</span>
            <span className="sk-dim">{state.workflow.name}</span>
            <span className="sk-header-task">{state.task}</span>
            <span className="sk-header-right">
              <span>{elapsed(state.createdAt, state.updatedAt)}</span>
              <span className="sk-cost">${state.totalUsage.costUsd.toFixed(4)}</span>
            </span>
          </>
        )}
      </header>
      <div className="sk-body">
        <nav className="sk-sidebar">
          <div className="sk-sidebar-title">Runs</div>
          {runs.map((run) => (
            <RunListItem
              key={run.runId}
              run={run}
              selected={run.runId === selectedRunId}
              onSelect={() => {
                setSelectedRunId(run.runId);
                setSelectedNode(null);
              }}
            />
          ))}
          {runs.length === 0 && (
            <div className="sk-dim sk-empty">
              run がまだありません。
              <br />
              <code>skynet run &lt;workflow&gt; "&lt;task&gt;"</code> を実行してください
            </div>
          )}
        </nav>
        <main className="sk-graph">
          {state ? (
            <WorkflowGraph
              run={state}
              events={events}
              selectedNode={selectedNode}
              onSelectNode={setSelectedNode}
            />
          ) : (
            <div className="sk-dim sk-empty">run を選択してください</div>
          )}
        </main>
        {state && selectedNode && (
          <NodePanel run={state} events={events} nodeKey={selectedNode} />
        )}
      </div>
    </div>
  );
}
