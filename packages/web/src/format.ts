export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function fmtCost(costUsd: number): string {
  return costUsd > 0 ? `$${costUsd.toFixed(4)}` : "$–";
}

export function fmtDuration(fromIso: string, toIso: string): string {
  const seconds = Math.max(0, Math.floor((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h${Math.floor((seconds % 3600) / 60)}m`;
}

export function timeAgo(iso: string): string {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s前`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h前`;
  return `${Math.floor(seconds / 86400)}d前`;
}

/** cwd の末尾 2 セグメントだけを表示用に返す。 */
export function shortPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts.slice(-2).join("/") || path;
}

/** 空白をつぶして max 文字に切り詰める（ノードラベル用）。 */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** "claude-haiku-4-5-20251001" → "haiku-4-5" のような短い表示名。 */
export function shortModel(model: string): string {
  return model.replace(/^claude-/, "").replace(/-\d{8}$/, "");
}
