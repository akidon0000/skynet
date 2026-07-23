# ⚡ skynet

**Graph engineering CLI — AI エージェントが「今何をしているか / 次に何をするか」をグラフで把握する。**

> このドキュメントは skynet を使ってマルチエージェントパイプラインを回したい開発者向けに、
> コンセプト・セットアップ・ワークフローの書き方を説明する。

## コンセプト

AI にタスクを投げると、進行はターミナルのログに流れて消えていく。skynet はエージェントの作業を
**ワークフローグラフ**として定義・実行し、進行状況をブラウザ上のライブグラフで可視化する。

- **ノード** = エージェント（Claude Agent SDK で実行）/ スクリプト / 承認ゲート / 合流点
- **遷移** = ノード完了時にエージェント自身が選ぶ選択肢（GO / NO-GO / PASS / FAIL …）
- **ループ** = レビュー差し戻しを遷移の循環 + `maxLoops` で表現
- **fan-out / join** = 並列ブランチと合流

基本モデルは **claude-haiku-4-5**（$1/$5 per MTok）。超低コスト・高速に生産物を出し、
重要なノードだけ `model:` で sonnet / opus に上げられる。

```mermaid
graph LR
  plan[Planner] -->|done| review[Plan Reviewer]
  review -->|go| impl[Implementer]
  review -->|no_go ×2まで| plan
  impl -->|done| qa[QA]
  qa -->|pass| done((完了))
  qa -->|fail ×3まで| impl
```

## セットアップ

```bash
git clone https://github.com/akidon0000/skynet.git
cd skynet
pnpm install && pnpm build
node packages/cli/dist/index.js --help   # または npm link で `skynet` を通す
```

エージェント実行には Claude Code の認証（または `ANTHROPIC_API_KEY`）が必要。

## 使い方

| コマンド | 説明 |
|---|---|
| `skynet init` | サンプルワークフロー `skynet-one.workflow.yaml` を生成 |
| `skynet run <workflow> "<task>"` | ワークフローを実行（`--model` で既定モデル上書き） |
| `skynet ui` | Web UI を起動（http://localhost:4200）— ライブグラフ + Claude Code セッションビューア |
| `skynet runs` | run 一覧を表示 |
| `skynet resume <runId>` | 中断した run をチェックポイントから再開 |

```bash
skynet ui &                       # ブラウザでグラフを開いておく
skynet init
skynet run skynet-one.workflow.yaml "READMEにインストール手順を追加する"
```

run の進行（ノードの実行中 / PASS / FAIL、ループ回数、ツール使用、トークン・コスト）が
グラフにリアルタイム反映される。ノードをクリックすると出力・アクティビティの詳細が見える。

**複数セッション対応**: 複数のターミナルや Claude Code セッションが同時に `skynet run` /
`skynet ui` を実行してよい。run は互いに独立で、UI は全セッションの run をまとめて表示する。
`skynet ui` は既にサーバが起動していればそれを共有する（二重起動しない）。

## Claude Code セッションのライブ表示（ゼロ設定）

skynet ui はワークフロー run に加えて、**ローカルで動いている Claude Code の全セッション**を可視化する。
hooks などの設定は一切不要 — Claude Code が常時書き出す transcript
（`~/.claude/projects/<project>/<session>.jsonl`）を fs.watch で tail して表示する。

| 場所 | 表示内容 |
|---|---|
| サイドバー「Claude Code」タブ | セッション一覧（タイトル・プロジェクト・active/idle・累計コスト） |
| プロセス（既定） | 作業過程のグラフ — ターンのスパイン + 💭 思考 → 🔧 ツール群 → 📝 応答のチェーン、🤖 subagent 起動の分岐。実行中ステップがパルス |
| マップ | ワークスペースマップ — 触ったファイルをディレクトリごとにクラスタリング、編集=緑/閲覧=グレー、ファイル間の移動をエッジで表示 |
| フィード | 会話の生ログ — プロンプト / 💭 thinking / 🔧 ツール実行 / 応答本文 |
| メタ行・ヘッダ | API 呼び出しごと＆セッション累計のモデル・トークン数・推定コスト |

複数の Claude Code セッションが同時に動いていても、サイドバーで切り替えてライブで追える。
コストは transcript の usage × モデル料金表から算出し、同一 API 応答の重複行は
`message.id` で排除して集計する。料金表にないモデルは `$–` と表示しトークン数のみ出す。
対象は直近30日に更新されたセッション、フィードは各セッション直近1000エントリ。

## ワークフロー定義

```yaml
name: my-pipeline
defaults:
  model: claude-haiku-4-5   # ノード単位で上書き可
start: plan
nodes:
  plan:
    type: agent
    prompt: |
      次のタスクの実装計画を作成してください: {{task}}
    allowedTools: [Read, Grep, Glob]
    transitions:
      - key: done
        to: review
  review:
    type: agent
    prompt: 計画をレビュー: {{input}}
    transitions:
      - key: go
        description: 問題なし。実装に進む
        to: implement
      - key: no_go
        description: 不備がある。差し戻す
        to: plan
        maxLoops: 2          # 無限ループ防止
  # ...
```

| ノード種別 | 動作 |
|---|---|
| `agent` | Claude Agent SDK で実行。遷移は構造化出力でエージェントが選択 |
| `script` | シェルコマンドを実行。最終行の JSON `{"transition": "...", "output": "..."}` で遷移選択 |
| `human` | 承認ゲート。CLI が対話で遷移を確認（UI 上は「承認待ち」表示） |
| `join` | fan-out した並列ブランチの合流。全ブランチ到着で次へ |
| `terminal` | 終端 |

プロンプト内では `{{task}}`（タスク）、`{{input}}`（直前ノードの出力）、
`{{outputs.<node>}}`（任意ノードの最終出力）が使える。

## 状態とコスト

- run の状態は `~/.skynet/runs/<runId>/` に永続化（`state.json` + `events.jsonl`）。
  中断しても `skynet resume` で途中から再開できる
- ノード別・run 全体のトークン数と USD コストを常時集計し、UI ヘッダに表示

## 開発

```bash
pnpm test        # vitest（エンジン・スキーマのユニットテスト）
pnpm typecheck
pnpm --filter @skynet/web dev   # UI 開発（:4200 の CLI サーバへ proxy）
```

構成: pnpm workspace — `packages/shared`（スキーマ・イベント型）/ `packages/cli`（エンジン + CLI + サーバ）/ `packages/web`（React Flow のグラフ UI）。

## 参考

- [respawn-llc/kent](https://github.com/respawn-llc/kent) — workflow graph の先行例。ノード/遷移/join のモデルを参考にした
- [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk) — エージェント実行基盤

## License

MIT
