import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import pc from "picocolors";

export const SAMPLE_WORKFLOW = `name: skynet-one
description: 計画 → 計画レビュー → 実装 → QA の汎用パイプライン（haiku 既定）
defaults:
  model: claude-haiku-4-5
  maxTurns: 30
start: plan
nodes:
  plan:
    type: agent
    name: Planner
    systemPrompt: |
      あなたは実装計画のスペシャリストです。コードベースを調査し、
      過不足のない実装計画を作ります。推測で情報を足さず、確認できた事実に基づいてください。
    prompt: |
      次のタスクの実装計画を作成してください。

      ## タスク
      {{task}}

      対象リポジトリを調査し、変更するファイル・変更内容・検証方法を含む計画を書いてください。
      レビュー指摘があれば反映してください: {{input}}
    allowedTools: [Read, Grep, Glob]
    transitions:
      - key: done
        description: 計画が完成した
        to: plan_review
  plan_review:
    type: agent
    name: Plan Reviewer
    systemPrompt: |
      あなたは辛口の設計レビュアーです。計画の抜け・曖昧さ・過剰設計を検出します。
    prompt: |
      次の実装計画をレビューしてください。

      ## タスク
      {{task}}

      ## 計画
      {{input}}

      問題がなければ go、修正が必要なら指摘一覧を output に書いて no_go を選んでください。
    allowedTools: [Read, Grep, Glob]
    transitions:
      - key: go
        description: 計画に問題がなく実装に進める
        to: implement
      - key: no_go
        description: 計画に不備があり作り直しが必要
        to: plan
        maxLoops: 2
  implement:
    type: agent
    name: Implementer
    systemPrompt: |
      あなたは計画に忠実なコーダーです。計画にない変更は加えません。
    prompt: |
      次の計画を実装してください。

      ## タスク
      {{task}}

      ## 計画
      {{outputs.plan}}

      QA からの指摘があれば修正してください: {{input}}
    allowedTools: [Read, Write, Edit, Bash, Grep, Glob]
    transitions:
      - key: done
        description: 実装が完了した
        to: qa
  qa:
    type: agent
    name: QA
    systemPrompt: |
      あなたは QA エンジニアです。実装がタスクと計画を満たすか検証します。
    prompt: |
      直近の実装を検証してください。

      ## タスク
      {{task}}

      ## 実装レポート
      {{input}}

      変更内容を確認し、問題があれば指摘一覧を output に書いて fail を選んでください。
    allowedTools: [Read, Bash, Grep, Glob]
    transitions:
      - key: pass
        description: 実装がタスクを満たしている
        to: done
      - key: fail
        description: 修正が必要な問題がある
        to: implement
        maxLoops: 3
  done:
    type: terminal
    name: 完了
`;

export function initCommand(opts: { force?: boolean }): void {
  const target = resolve("skynet-one.workflow.yaml");
  if (existsSync(target) && !opts.force) {
    console.error(pc.red(`${target} は既に存在します（--force で上書き）`));
    process.exitCode = 1;
    return;
  }
  writeFileSync(target, SAMPLE_WORKFLOW);
  console.log(pc.green(`✓ ${target} を作成しました`));
  console.log(pc.dim(`  実行例: skynet run skynet-one.workflow.yaml "READMEにインストール手順を追加する"`));
}
