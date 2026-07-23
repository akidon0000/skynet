import { useMemo } from "react";
import type { RunEvent, RunState } from "@skynet/shared";

export interface NodePanelProps {
  run: RunState;
  events: RunEvent[];
  nodeKey: string;
}

export function NodePanel({ run, events, nodeKey }: NodePanelProps) {
  const node = run.workflow.nodes[nodeKey];
  const nodeState = run.nodeStates[nodeKey];

  const feed = useMemo(
    () =>
      events.filter(
        (e) =>
          (e.type === "node_stream" ||
            e.type === "node_activity" ||
            e.type === "node_completed" ||
            e.type === "node_failed") &&
          e.nodeKey === nodeKey,
      ),
    [events, nodeKey],
  );

  if (!node || !nodeState) return null;

  return (
    <aside className="sk-panel">
      <h2>{node.name ?? nodeKey}</h2>
      <div className="sk-panel-meta">
        <span className={`sk-chip sk-chip-${nodeState.status}`}>{nodeState.status}</span>
        <span>attempts: {nodeState.attempts}</span>
        {nodeState.usage.costUsd > 0 && <span>${nodeState.usage.costUsd.toFixed(4)}</span>}
      </div>
      {nodeState.usage.inputTokens > 0 && (
        <div className="sk-panel-usage">
          in {nodeState.usage.inputTokens.toLocaleString()} / out{" "}
          {nodeState.usage.outputTokens.toLocaleString()} tokens
        </div>
      )}
      {nodeState.lastError && <pre className="sk-panel-error">{nodeState.lastError}</pre>}
      <div className="sk-panel-feed">
        {feed.map((event) => {
          switch (event.type) {
            case "node_activity":
              return (
                <div key={event.seq} className="sk-feed-activity">
                  ⚙ {event.activity}
                </div>
              );
            case "node_stream":
              return (
                <pre key={event.seq} className="sk-feed-stream">
                  {event.chunk}
                </pre>
              );
            case "node_completed":
              return (
                <div key={event.seq} className="sk-feed-done">
                  ✓ {event.transition ? `→ ${event.transition}` : "完了"}
                  {event.output && <pre className="sk-feed-output">{event.output}</pre>}
                </div>
              );
            case "node_failed":
              return (
                <div key={event.seq} className="sk-feed-error">
                  ✗ {event.error}
                </div>
              );
            default:
              return null;
          }
        })}
        {feed.length === 0 && <div className="sk-dim">まだ実行されていません</div>}
      </div>
    </aside>
  );
}
