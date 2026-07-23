import type { NodeUsage } from "./events.js";

/**
 * Claude Code セッションの表示用モデル。
 * データ源は `~/.claude/projects/<project>/<sessionId>.jsonl`（Claude Code が
 * 常時書き出す transcript）。hooks 等の設定なしで読み取れる。
 */
export interface ClaudeSessionSummary {
  sessionId: string;
  /** transcript の親ディレクトリ名（プロジェクト識別子） */
  projectDir: string;
  /** セッションの作業ディレクトリ（transcript 行から取得。無ければ projectDir） */
  cwd: string;
  title: string;
  gitBranch?: string;
  updatedAt: string;
  /** 直近2分以内に transcript が更新されていれば true */
  active: boolean;
  totalUsage: NodeUsage;
  models: string[];
  /** ユーザーの発話（プロンプト）数 */
  turns: number;
}

export type ClaudeEntryKind = "user" | "thinking" | "text" | "tool" | "meta";

export interface ClaudeEntry {
  seq: number;
  ts: string;
  kind: ClaudeEntryKind;
  /** user / thinking / text の本文 */
  text?: string;
  tool?: { name: string; detail: string };
  /** API 呼び出し1回分のモデルと usage（meta エントリのみ） */
  meta?: { model: string; usage: NodeUsage };
  /** subagent（sidechain）由来なら true */
  sidechain?: boolean;
}

export interface ClaudeSessionDetail {
  summary: ClaudeSessionSummary;
  /** 直近 ENTRY_CAP 件（古い履歴は truncated=true で省略） */
  entries: ClaudeEntry[];
  truncated: boolean;
}
