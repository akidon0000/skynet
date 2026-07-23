#!/usr/bin/env node
import { Command } from "commander";
import pc from "picocolors";
import { initCommand } from "./commands/init.js";
import { runCommand } from "./commands/run.js";
import { resumeCommand } from "./commands/resume.js";
import { uiCommand } from "./commands/ui.js";
import { listRuns } from "./engine/store.js";
import { SKYNET_VERSION } from "./version.js";

const program = new Command();

program
  .name("skynet")
  .description("Graph engineering CLI — AI エージェントの動きをグラフで把握する")
  .version(SKYNET_VERSION);

program
  .command("init")
  .description("サンプルワークフロー (skynet-one.workflow.yaml) を生成する")
  .option("--force", "既存ファイルを上書きする")
  .action(initCommand);

program
  .command("run")
  .description("ワークフローを実行する")
  .argument("<workflow>", "ワークフロー YAML のパス")
  .argument("<task>", "実行するタスクの説明")
  .option("--cwd <dir>", "エージェントの作業ディレクトリ（既定: カレント）")
  .option("--model <model>", "既定モデルの上書き（例: claude-sonnet-4-6）")
  .action(runCommand);

program
  .command("resume")
  .description("中断した run をチェックポイントから再開する")
  .argument("<runId>")
  .option("--cwd <dir>", "エージェントの作業ディレクトリ")
  .action(resumeCommand);

program
  .command("runs")
  .description("run の一覧を表示する")
  .action(() => {
    for (const run of listRuns()) {
      const statusColor =
        run.status === "completed" ? pc.green : run.status === "running" ? pc.cyan : pc.yellow;
      console.log(
        `${run.runId}  ${statusColor(run.status.padEnd(13))} $${run.totalUsage.costUsd.toFixed(4)}  ${pc.dim(run.task.slice(0, 60))}`,
      );
    }
  });

program
  .command("ui")
  .description("ライブグラフの Web UI を起動する")
  .option("--port <port>", "ポート番号", "4200")
  .option("--no-open", "ブラウザを自動で開かない")
  .action(uiCommand);

program.parseAsync().catch((error: unknown) => {
  console.error(pc.red(error instanceof Error ? error.message : String(error)));
  process.exit(1);
});
