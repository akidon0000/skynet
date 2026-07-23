import { useEffect, useRef } from "react";
import type { ClaudeEntry, ClaudeSessionDetail } from "@skynet/shared";
import { fmtCost, fmtTokens, shortModel } from "./format.js";

export function ClaudeEntryRow({ entry }: { entry: ClaudeEntry }) {
  const side = entry.sidechain ? " sk-ce-side" : "";
  switch (entry.kind) {
    case "user":
      return (
        <div className={`sk-ce sk-ce-user${side}`}>
          <div className="sk-ce-tag">👤 user</div>
          <pre className="sk-ce-body">{entry.text}</pre>
        </div>
      );
    case "meta": {
      const { model, usage } = entry.meta!;
      return (
        <div className={`sk-ce-meta${side}`}>
          <span className="sk-ce-model">{shortModel(model)}</span>
          <span>
            in {fmtTokens(usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens)} · out{" "}
            {fmtTokens(usage.outputTokens)}
          </span>
          <span className="sk-cost">{fmtCost(usage.costUsd)}</span>
        </div>
      );
    }
    case "thinking":
      return (
        <details className={`sk-ce sk-ce-thinking${side}`} open={(entry.text?.length ?? 0) < 600}>
          <summary>💭 thinking</summary>
          <pre className="sk-ce-body">{entry.text}</pre>
        </details>
      );
    case "text":
      return (
        <div className={`sk-ce sk-ce-text${side}`}>
          <pre className="sk-ce-body">{entry.text}</pre>
        </div>
      );
    case "tool":
      return (
        <div className={`sk-ce-tool${side}`}>
          🔧 {entry.tool!.name}
          {entry.tool!.detail && <span className="sk-dim"> {entry.tool!.detail}</span>}
        </div>
      );
  }
}

export function ClaudeSessionView({ detail }: { detail: ClaudeSessionDetail }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  // 末尾付近を見ているときだけ新着で自動スクロールする
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [detail.entries.length]);

  return (
    <div
      ref={scrollRef}
      className="sk-claude-scroll"
      onScroll={(e) => {
        const el = e.currentTarget;
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
    >
      <div className="sk-claude-feed">
        {detail.truncated && (
          <div className="sk-dim sk-claude-truncated">
            古い履歴は省略（直近 {detail.entries.length} 件を表示）
          </div>
        )}
        {detail.entries.map((entry) => (
          <ClaudeEntryRow key={entry.seq} entry={entry} />
        ))}
      </div>
    </div>
  );
}
