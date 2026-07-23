import open from "open";
import pc from "picocolors";
import { startServer, isSkynetServer } from "../server/server.js";

/**
 * Idempotent across concurrent Claude Code sessions: if a skynet UI is
 * already listening on the port, share it instead of failing.
 */
export async function uiCommand(opts: { port?: string; open?: boolean }): Promise<void> {
  const port = Number(opts.port ?? 4200);
  const url = `http://localhost:${port}`;

  if (await isSkynetServer(url)) {
    console.log(pc.green(`✓ 既に skynet ui が起動しています: ${url}`));
    console.log(pc.dim("  複数のセッション / ターミナルから同じ UI を共有できます"));
    if (opts.open !== false) await open(url);
    return;
  }

  await startServer(port);
  console.log(pc.green(`✓ skynet ui: ${url}`));
  console.log(pc.dim("  Ctrl+C で終了。run の進行はリアルタイムにグラフへ反映されます"));
  if (opts.open !== false) await open(url);
}
