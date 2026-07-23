import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaudeStore } from "./store.js";

let root: string;

const SESSION_ID = "aaaa1111-2222-3333-4444-555566667777";

function line(obj: unknown): string {
  return `${JSON.stringify(obj)}\n`;
}

function fixtureLines(): string {
  const usage = {
    input_tokens: 100,
    output_tokens: 50,
    cache_read_input_tokens: 1000,
    cache_creation_input_tokens: 0,
  };
  const base = {
    sessionId: SESSION_ID,
    cwd: "/tmp/demo",
    gitBranch: "main",
    isSidechain: false,
  };
  return [
    line({ type: "custom-title", customTitle: "デモセッション", sessionId: SESSION_ID }),
    line({
      ...base,
      type: "user",
      timestamp: "2026-07-23T10:00:00.000Z",
      message: { role: "user", content: "テストを書いて" },
    }),
    // 同一 API 応答（message.id 同一）が content ブロックごとに 3 行に分かれるのが実際の形式
    line({
      ...base,
      type: "assistant",
      timestamp: "2026-07-23T10:00:05.000Z",
      message: {
        id: "msg_1",
        model: "claude-haiku-4-5",
        content: [{ type: "thinking", thinking: "まず設計を考える" }],
        usage,
      },
    }),
    line({
      ...base,
      type: "assistant",
      timestamp: "2026-07-23T10:00:06.000Z",
      message: {
        id: "msg_1",
        model: "claude-haiku-4-5",
        content: [{ type: "text", text: "了解しました" }],
        usage,
      },
    }),
    line({
      ...base,
      type: "assistant",
      timestamp: "2026-07-23T10:00:07.000Z",
      message: {
        id: "msg_1",
        model: "claude-haiku-4-5",
        content: [{ type: "tool_use", name: "Bash", input: { command: "ls -la" } }],
        usage,
      },
    }),
  ].join("");
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "skynet-claude-test-"));
  process.env.SKYNET_CLAUDE_PROJECTS = join(root, "projects");
  const projectDir = join(root, "projects", "-tmp-demo");
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(join(projectDir, `${SESSION_ID}.jsonl`), fixtureLines());
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  delete process.env.SKYNET_CLAUDE_PROJECTS;
});

describe("ClaudeStore", () => {
  it("transcript からタイトル・コスト・エントリを組み立て、usage は message.id で重複排除する", async () => {
    const store = new ClaudeStore();
    const sessions = await store.list();
    expect(sessions).toHaveLength(1);

    const summary = sessions[0]!;
    expect(summary.title).toBe("デモセッション");
    expect(summary.cwd).toBe("/tmp/demo");
    expect(summary.gitBranch).toBe("main");
    expect(summary.turns).toBe(1);
    expect(summary.models).toEqual(["claude-haiku-4-5"]);
    // 3 行に同じ usage が書かれていても 1 回分だけ課金計上する
    expect(summary.totalUsage.inputTokens).toBe(100);
    expect(summary.totalUsage.costUsd).toBeCloseTo(
      (100 * 1 + 50 * 5 + 1000 * 0.1) / 1_000_000,
      10,
    );

    const detail = await store.detail(SESSION_ID);
    expect(detail).not.toBeNull();
    expect(detail!.entries.map((e) => e.kind)).toEqual([
      "user",
      "meta",
      "thinking",
      "text",
      "tool",
    ]);
    expect(detail!.entries.find((e) => e.kind === "tool")!.tool).toEqual({
      name: "Bash",
      detail: "ls -la",
    });
  });

  it("追記された行だけを増分パースする", async () => {
    const store = new ClaudeStore();
    await store.list();

    appendFileSync(
      join(root, "projects", "-tmp-demo", `${SESSION_ID}.jsonl`),
      line({
        type: "user",
        sessionId: SESSION_ID,
        timestamp: "2026-07-23T10:01:00.000Z",
        message: { role: "user", content: "続きをお願い" },
      }),
    );

    const sessions = await store.list();
    expect(sessions[0]!.turns).toBe(2);
    const detail = await store.detail(SESSION_ID);
    expect(detail!.entries.at(-1)).toMatchObject({ kind: "user", text: "続きをお願い" });
  });

  it("command ラッパや system-reminder はプロンプトとして数えない", async () => {
    const store = new ClaudeStore();
    appendFileSync(
      join(root, "projects", "-tmp-demo", `${SESSION_ID}.jsonl`),
      line({
        type: "user",
        sessionId: SESSION_ID,
        timestamp: "2026-07-23T10:02:00.000Z",
        message: { role: "user", content: "<system-reminder>ignore me</system-reminder>" },
      }),
    );
    const sessions = await store.list();
    expect(sessions[0]!.turns).toBe(1);
  });
});
