# skynet

AI エージェントのワークフローをグラフ定義・実行し、ブラウザでライブ可視化する CLI。詳細は README.md。

## 構成（pnpm workspace）

- `packages/shared` — ワークフロー schema (zod v4) + Run イベント/状態型。cli と web の共有言語
- `packages/cli` — エンジン（`src/engine/`）+ commander CLI + Hono/WebSocket サーバ（`src/server/`）
- `packages/web` — React 19 + @xyflow/react のグラフ UI。build 成果物を cli サーバが配信

## コマンド

```bash
pnpm install
pnpm build        # shared → web → cli の順（この順序必須）
pnpm test         # vitest（packages/cli のエンジンテスト）
pnpm typecheck
node packages/cli/dist/index.js <cmd>   # ビルド後の CLI 実行
pnpm --filter @skynet/cli dev           # tsx で CLI を直接実行
```

## 設計上の要点

- agent ノードは `@anthropic-ai/claude-agent-sdk` の `query()` で実行。遷移選択は
  `outputFormat: json_schema` の構造化出力（`packages/cli/src/engine/agent.ts`）
- 既定モデル `claude-haiku-4-5`。ノード単位で `model:` 上書き
- run 状態は `~/.skynet/runs/<runId>/`（`state.json` + `events.jsonl`）。
  UI サーバは events.jsonl を fs.watch で tail して WebSocket 配信（プロセス間 IPC なし）
- fan-out は遷移 `to: [a, b]`、join は「全トークンが同一 join に到着」で合流
- `skynet ui` は冪等: `/api/health` で既存の skynet サーバを検出したら再利用する
  （複数の Claude Code セッションが同時に ui を叩いても衝突しない）
- Claude Code セッション表示はゼロ設定: `~/.claude/projects/*/*.jsonl`（Claude Code の
  transcript）を `ClaudeStore`（`packages/cli/src/claude/store.ts`）が fs.watch + 増分パース。
  usage は `message.id` で重複排除（同一 API 応答が content ブロックごとに複数行になるため）。
  対象は直近30日、エントリは各セッション直近1000件
- ワークフロー YAML 内でシェルコマンドに `{...}` を含める場合はブロックスカラー（`|`）必須

## ロードマップ

- [ ] Phase 2: `skynet git` — 100+ ブランチ / worktree の可視化
      （`git for-each-ref` + `git worktree list --porcelain`、プレフィックスクラスタリング、stale フィルタ）
- [ ] agent ノードの実 API E2E（script ノード E2E とユニットテストは済み）
- [ ] `npm publish`（bin 配布、web dist の同梱方法要検討）
