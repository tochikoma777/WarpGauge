import type { Watermark } from "./types";

export function formatMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return `${value.toFixed(4)} ms`;
}

export function formatCi(
  ci: { lower: number; upper: number } | null | undefined,
): string {
  if (!ci) {
    return "—";
  }
  return `[${ci.lower.toFixed(4)}, ${ci.upper.toFixed(4)}]`;
}

export function shortHash(hash: string): string {
  return hash.slice(0, 10);
}

export function formatRatio(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return value.toFixed(3);
}

export function formatWindow(filter: Record<string, unknown>): string {
  const parts = Object.entries(filter).map(
    ([key, value]) => `${key}=${String(value)}`,
  );
  return parts.length > 0 ? parts.join(" · ") : "—";
}

export function formatWatermark(watermark: Watermark): string {
  const protocols = watermark.protocol_ids.length
    ? watermark.protocol_ids.map(shortHash).join(", ")
    : "protocol 未记录";
  const dtypes = watermark.dtypes.length ? watermark.dtypes.join(", ") : "dtype 未记录";
  const shapes = watermark.shape_ids.length
    ? watermark.shape_ids.join(", ")
    : "shape 未记录";
  return [
    watermark.environment,
    `protocol ${protocols}`,
    `dtype ${dtypes}`,
    `shape ${shapes}`,
    `会话 ${watermark.session_count}`,
    `日期 ${watermark.date_count}`,
    watermark.visibility === "local" ? "本地私有模式" : "公开视图",
  ].join(" · ");
}