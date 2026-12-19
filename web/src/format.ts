import type { ImplementationManifest, Watermark } from "./types";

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
export function formatChartConditions(watermark: Watermark): string {
  const protocols = watermark.protocol_ids.length
    ? watermark.protocol_ids.map(shortHash).join(", ")
    : "protocol 未记录";
  const dtypes = watermark.dtypes.length ? watermark.dtypes.join(", ") : "dtype 未记录";
  const shapes = watermark.shape_ids.length
    ? watermark.shape_ids.join(", ")
    : "shape 未记录";
  return [
    `protocol ${protocols}`,
    `dtype ${dtypes}`,
    `shape ${shapes}`,
    `会话 ${watermark.session_count} · 日期 ${watermark.date_count}`,
  ].join(" · ");
}

export function shapeDefinitionText(shape: Record<string, unknown>): string {
  const preferred = ["B", "Hq", "Hkv", "Lq", "Lkv", "D", "M", "N", "K"];
  const keys = [
    ...preferred.filter((key) => key in shape),
    ...Object.keys(shape).filter(
      (key) => key !== "shape_id" && !preferred.includes(key),
    ),
  ];
  return keys
    .map((key) =>
      key === "shape_id" ? `shape_id=${String(shape[key])}` : `${key}=${String(shape[key])}`,
    )
    .join(" · ");
}

export type ManifestSummary = {
  name: string;
  language: string;
  license: string;
  source: string;
  commit: string | null;
  buildMode: string | null;
};

export function manifestSummary(
  manifest: ImplementationManifest | null | undefined,
  fallbackId?: string,
): ManifestSummary {
  const license = manifest?.license;
  const spdx =
    license && typeof license === "object"
      ? [license.spdx_id, license.redistribution ? `redistribution ${license.redistribution}` : null, license.result_publication ? `publication ${license.result_publication}` : null]
          .filter(Boolean)
          .join(" · ")
      : "";
  return {
    name: manifest?.name || (fallbackId ? `impl ${shortHash(fallbackId)}` : "manifest 未记录"),
    language: manifest?.language || "语言未记录",
    license: spdx || "许可证未记录",
    source: manifest?.source_url || "来源未记录",
    commit: manifest?.source_commit ?? null,
    buildMode: manifest?.build_mode ?? null,
  };
}
