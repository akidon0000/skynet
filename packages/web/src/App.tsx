import { useEffect, useState } from "react";
import type { ClaudeSessionSummary, RunSummary } from "@skynet/shared";
import { useClaudeSession, useClaudeSessions, useRun, useRuns, useServerInfo } from "./hooks.js";
import { WorkflowGraph } from "./WorkflowGraph.js";
import { NodePanel } from "./NodePanel.js";
import { ClaudeSessionView } from "./ClaudeSessionView.js";
import { ClaudeProcessGraph } from "./ClaudeProcessGraph.js";
import { ClaudeWorkspaceMap } from "./ClaudeWorkspaceMap.js";
import { fmtCost, fmtTokens, shortPath, timeAgo } from "./format.js";

type View = "claude" | "runs";
type ClaudeMode = "process" | "map" | "feed";

function elapsed(from: string, to: string): string {
  const ms = new Date(to).getTime() - new Date(from).getTime();
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m${seconds % 60}s` : `${seconds}s`;
}

function ConnDot({ connected }: { connected: boolean }) {
  return (
    <span
      className={`sk-conn${connected ? " sk-conn-on" : ""}`}
      title={connected ? "サーバに接続中" : "サーバに再接続中…"}
    >
      <span className="sk-conn-dot" />
      {connected ? "live" : "reconnecting"}
    </span>
  );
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

function SessionListItem({
  session,
  selected,
  onSelect,
}: {
  session: ClaudeSessionSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button className={`sk-run${selected ? " sk-run-selected" : ""}`} onClick={onSelect}>
      <div className="sk-run-row">
        <span className={`sk-chip${session.active ? " sk-chip-running" : ""}`}>
          {session.active ? "● active" : "idle"}
        </span>
        <span className="sk-dim">{timeAgo(session.updatedAt)}</span>
      </div>
      <div className="sk-run-task">{session.title}</div>
      <div className="sk-dim sk-run-id">
        {shortPath(session.cwd)} · {fmtCost(session.totalUsage.costUsd)}
      </div>
    </button>
  );
}

export function App() {
  const serverInfo = useServerInfo();
  const [view, setView] = useState<View>("claude");

  const runs = useRuns();
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const { state, events, connected: runConnected } = useRun(view === "runs" ? selectedRunId : null);

  const sessions = useClaudeSessions();
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [claudeMode, setClaudeMode] = useState<ClaudeMode>("process");
  const claude = useClaudeSession(view === "claude" ? selectedSessionId : null);

  useEffect(() => {
    if (!selectedRunId && runs.length > 0) setSelectedRunId(runs[0]!.runId);
  }, [runs, selectedRunId]);
  useEffect(() => {
    if (!selectedSessionId && sessions.length > 0) setSelectedSessionId(sessions[0]!.sessionId);
  }, [sessions, selectedSessionId]);

  const claudeSummary = claude.detail?.summary;

  return (
    <div className="sk-app">
      <header className="sk-header">
        <span className="sk-logo">⚡ skynet</span>
        {serverInfo && <span className="sk-version">v{serverInfo.version}</span>}
        {view === "runs" && state && (
          <>
            <span className={`sk-chip sk-chip-${state.status}`}>{state.status}</span>
            <span className="sk-dim">{state.workflow.name}</span>
            <span className="sk-header-task">{state.task}</span>
            <span className="sk-header-right">
              <span>{elapsed(state.createdAt, state.updatedAt)}</span>
              <span className="sk-cost">${state.totalUsage.costUsd.toFixed(4)}</span>
              <ConnDot connected={runConnected} />
            </span>
          </>
        )}
        {view === "claude" && claudeSummary && (
          <>
            <span className={`sk-chip${claudeSummary.active ? " sk-chip-running" : ""}`}>
              {claudeSummary.active ? "● active" : "idle"}
            </span>
            <span className="sk-dim">{shortPath(claudeSummary.cwd)}</span>
            <span className="sk-header-task">{claudeSummary.title}</span>
            <span className="sk-header-right">
              <span>
                in{" "}
                {fmtTokens(
                  claudeSummary.totalUsage.inputTokens +
                    claudeSummary.totalUsage.cacheReadTokens +
                    claudeSummary.totalUsage.cacheWriteTokens,
                )}{" "}
                · out {fmtTokens(claudeSummary.totalUsage.outputTokens)}
              </span>
              <span className="sk-cost">{fmtCost(claudeSummary.totalUsage.costUsd)}</span>
              <ConnDot connected={claude.connected} />
            </span>
          </>
        )}
      </header>
      <div className="sk-body">
        <nav className="sk-sidebar">
          <div className="sk-tabs">
            <button
              className={`sk-tab${view === "claude" ? " sk-tab-active" : ""}`}
              onClick={() => setView("claude")}
            >
              Claude Code
            </button>
            <button
              className={`sk-tab${view === "runs" ? " sk-tab-active" : ""}`}
              onClick={() => setView("runs")}
            >
              Workflows
            </button>
          </div>
          {view === "claude" && (
            <>
              {sessions.map((session) => (
                <SessionListItem
                  key={session.sessionId}
                  session={session}
                  selected={session.sessionId === selectedSessionId}
                  onSelect={() => setSelectedSessionId(session.sessionId)}
                />
              ))}
              {sessions.length === 0 && (
                <div className="sk-dim sk-empty">
                  Claude Code セッションが見つかりません。
                  <br />
                  <code>~/.claude/projects</code> を監視しています
                </div>
              )}
            </>
          )}
          {view === "runs" && (
            <>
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
            </>
          )}
        </nav>
        <main className="sk-graph">
          {view === "runs" &&
            (state ? (
              <WorkflowGraph
                run={state}
                events={events}
                selectedNode={selectedNode}
                onSelectNode={setSelectedNode}
              />
            ) : (
              <div className="sk-dim sk-empty">run を選択してください</div>
            ))}
          {view === "claude" &&
            (claude.detail ? (
              <>
                <div className="sk-viewtoggle">
                  <button
                    className={`sk-tab${claudeMode === "process" ? " sk-tab-active" : ""}`}
                    onClick={() => setClaudeMode("process")}
                  >
                    プロセス
                  </button>
                  <button
                    className={`sk-tab${claudeMode === "map" ? " sk-tab-active" : ""}`}
                    onClick={() => setClaudeMode("map")}
                  >
                    マップ
                  </button>
                  <button
                    className={`sk-tab${claudeMode === "feed" ? " sk-tab-active" : ""}`}
                    onClick={() => setClaudeMode("feed")}
                  >
                    フィード
                  </button>
                </div>
                {claudeMode === "process" && <ClaudeProcessGraph detail={claude.detail} />}
                {claudeMode === "map" && <ClaudeWorkspaceMap detail={claude.detail} />}
                {claudeMode === "feed" && <ClaudeSessionView detail={claude.detail} />}
              </>
            ) : (
              <div className="sk-dim sk-empty">セッションを選択してください</div>
            ))}
        </main>
        {view === "runs" && state && selectedNode && (
          <NodePanel run={state} events={events} nodeKey={selectedNode} />
        )}
      </div>
    </div>
  );
}
