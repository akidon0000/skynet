import open from "open";
import pc from "picocolors";
import { startServer } from "../server/server.js";

export async function uiCommand(opts: { port?: string; open?: boolean }): Promise<void> {
  const port = Number(opts.port ?? 4200);
  const { url } = await startServer(port);
  console.log(pc.green(`✓ skynet ui: ${url}`));
  console.log(pc.dim("  Ctrl+C で終了。run の進行はリアルタイムにグラフへ反映されます"));
  if (opts.open !== false) await open(url);
}
