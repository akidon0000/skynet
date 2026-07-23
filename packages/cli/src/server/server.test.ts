import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isSkynetServer, startServer } from "./server.js";

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "skynet-server-test-"));
  process.env.SKYNET_HOME = home;
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  delete process.env.SKYNET_HOME;
});

describe("server", () => {
  it("answers health checks and rejects a duplicate port with a clear error", async () => {
    const port = 4390 + Math.floor(Math.random() * 500);
    const { url, close } = await startServer(port);
    try {
      const res = await fetch(`${url}/api/health`);
      expect(((await res.json()) as { app: string }).app).toBe("skynet");
      expect(await isSkynetServer(url)).toBe(true);

      await expect(startServer(port)).rejects.toThrow("使用中");
    } finally {
      close();
    }
  });

  it("reports non-skynet endpoints as not reusable", async () => {
    expect(await isSkynetServer("http://localhost:1")).toBe(false);
  });
});
