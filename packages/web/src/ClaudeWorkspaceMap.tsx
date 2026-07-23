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
import type { ClaudeEntry, ClaudeSessionDetail } from "@skynet/shared";
import { ClaudeEntryRow } from "./ClaudeSessionView.js";

/**
 * ワークスペースマップ: セッション中に AI が触ったファイルをディレクトリごとに
 * クラスタリングし、ファイル間の移動をエッジで示す。会話は直列でもファイル操作は
 * グラフ構造を持つ — 「今どこを歩き回っているか」を俯瞰するビュー。
 */

const WRITE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const READ_TOOLS = new Set(["Read"]);

interface FileStat {
  path: string;
  dir: string;
  name: string;
  reads: number;
  writes: number;
  firstSeq: number;
  lastSeq: number;
}

interface WorkspaceModel {
  files: FileStat[];
  /** `${from}→${to}` → 回数 */
  transitions: Map<string, number>;
  lastPath?: string;
  lastEdge?: string;
}

function relativize(path: string, cwd: string): string {
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);
  return path.replace(/^\/Users\/[^/]+/, "~");
}

function buildModel(entries: ClaudeEntry[], cwd: string): WorkspaceModel {
  const files = new Map<string, FileStat>();
  const transitions = new Map<string, number>();
  let prev: string | undefined;
  let lastPath: string | undefined;
  let lastEdge: string | undefined;

  for (const entry of entries) {
    if (entry.kind !== "tool" || !entry.tool || entry.sidechain) continue;
    const { name, detail } = entry.tool;
    const isWrite = WRITE_TOOLS.has(name);
    if (!isWrite && !READ_TOOLS.has(name)) continue;
    if (!detail.startsWith("/") && !detail.startsWith("~")) continue;

    const path = relativize(detail, cwd);
    let file = files.get(path);
    if (!file) {
      const slash = path.lastIndexOf("/");
      file = {
        path,
        dir: slash === -1 ? "." : path.slice(0, slash),
        name: slash === -1 ? path : path.slice(slash + 1),
        reads: 0,
        writes: 0,
        firstSeq: entry.seq,
        lastSeq: entry.seq,
      };
      files.set(path, file);
    }
    if (isWrite) file.writes += 1;
    else file.reads += 1;
    file.lastSeq = entry.seq;

    if (prev && prev !== path) {
      const key = `${prev}→${path}`;
      transitions.set(key, (transitions.get(key) ?? 0) + 1);
      lastEdge = key;
    }
    prev = path;
    lastPath = path;
  }
  return { files: [...files.values()], transitions, lastPath, lastEdge };
}

function shortDir(dir: string): string {
  const parts = dir.split("/").filter(Boolean);
  return parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : dir;
}

interface FileNodeData extends Record<string, unknown> {
  file: FileStat;
  current: boolean;
  selected: boolean;
}

type FileNode = Node<FileNodeData, "cfile">;

function ClaudeFileNode({ data }: NodeProps<FileNode>) {
  const { file, current, selected } = data;
  const color = current ? "#38bdf8" : file.writes > 0 ? "#34d399" : "#4b5263";
  return (
    <div
      className={`sk-node sk-fnode${current ? " sk-node-running" : ""}${selected ? " sk-node-selected" : ""}`}
      style={{ borderColor: color }}
    >
      <Handle type="target" position={Position.Left} />
      <div className="sk-node-head">
        <span className="sk-node-dot" style={{ background: color }} />
        <span className="sk-node-title" title={file.path}>
          {file.name}
        </span>
      </div>
      <div className="sk-node-meta">
        {file.writes > 0 && <span style={{ color: "#34d399" }}>✏️ {file.writes}</span>}
        {file.reads > 0 && <span>📖 {file.reads}</span>}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

type DirNodeData = { label: string } & Record<string, unknown>;
type DirNode = Node<DirNodeData, "cdir">;

function ClaudeDirNode({ data }: NodeProps<DirNode>) {
  return <div className="sk-dnode">{data.label}</div>;
}

const nodeTypes = { cfile: ClaudeFileNode, cdir: ClaudeDirNode };

const COL_WIDTH = 320;
const ROW_HEIGHT = 92;

function FilePanel({ file, entries }: { file: FileStat; entries: ClaudeEntry[] }) {
  const touches = entries.filter(
    (e) => e.kind === "tool" && e.tool && e.tool.detail.endsWith(file.path.replace(/^~/, "")),
  );
  return (
    <aside className="sk-panel">
      <h2>{file.name}</h2>
      <div className="sk-panel-meta">
        <span className="sk-dim">{file.dir}</span>
      </div>
      <div className="sk-panel-usage">
        ✏️ 編集 {file.writes} 回 · 📖 閲覧 {file.reads} 回
      </div>
      <div className="sk-panel-feed">
        {touches.map((entry) => (
          <ClaudeEntryRow key={entry.seq} entry={entry} />
        ))}
      </div>
    </aside>
  );
}

export function ClaudeWorkspaceMap({ detail }: { detail: ClaudeSessionDetail }) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const model = useMemo(
    () => buildModel(detail.entries, detail.summary.cwd),
    [detail.entries, detail.summary.cwd],
  );
  const active = detail.summary.active;

  if (model.files.length === 0) {
    return (
      <div className="sk-dim sk-empty">
        このセッションにはまだファイル操作がありません（フィードで会話を確認できます）
      </div>
    );
  }

  // ディレクトリ = 列。初めて触れた順に左から並べ、列内も触れた順。
  const dirs = new Map<string, FileStat[]>();
  for (const file of model.files) {
    const list = dirs.get(file.dir) ?? [];
    list.push(file);
    dirs.set(file.dir, list);
  }
  const dirList = [...dirs.entries()].sort(
    (a, b) =>
      Math.min(...a[1].map((f) => f.firstSeq)) - Math.min(...b[1].map((f) => f.firstSeq)),
  );

  const nodes: Node[] = [];
  const position = new Map<string, { col: number; row: number }>();
  dirList.forEach(([dir, files], col) => {
    nodes.push({
      id: `dir:${dir}`,
      type: "cdir",
      position: { x: col * COL_WIDTH, y: -36 },
      data: { label: shortDir(dir) },
      selectable: false,
      draggable: false,
    } satisfies DirNode);
    files
      .sort((a, b) => a.firstSeq - b.firstSeq)
      .forEach((file, row) => {
        position.set(file.path, { col, row });
        nodes.push({
          id: file.path,
          type: "cfile",
          position: { x: col * COL_WIDTH, y: row * ROW_HEIGHT },
          data: {
            file,
            current: active && model.lastPath === file.path,
            selected: selectedPath === file.path,
          },
        } satisfies FileNode);
      });
  });

  const edges: Edge[] = [...model.transitions.entries()].map(([key, count]) => {
    const [source, target] = key.split("→") as [string, string];
    const isLatest = active && model.lastEdge === key;
    return {
      id: key,
      source,
      target,
      label: count > 1 ? `×${count}` : undefined,
      animated: isLatest,
      style: {
        stroke: isLatest ? "#7dd3fc" : count > 1 ? "#5b6273" : "#3a3f4b",
        strokeWidth: isLatest ? 2.5 : Math.min(1 + count * 0.4, 3),
      },
      labelStyle: { fill: "#8b93a7", fontSize: 10 },
      labelBgStyle: { fill: "#171a21", fillOpacity: 0.85 },
    };
  });

  const selectedFile = model.files.find((f) => f.path === selectedPath);

  return (
    <div className="sk-claude-graph">
      <div className="sk-claude-graph-canvas">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_, node) => {
            if (node.type === "cfile") setSelectedPath(node.id);
          }}
          onPaneClick={() => setSelectedPath(null)}
          nodesDraggable
          nodesConnectable={false}
          colorMode="dark"
        >
          <Background color="#232733" gap={24} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      {selectedFile && <FilePanel file={selectedFile} entries={detail.entries} />}
    </div>
  );
}
