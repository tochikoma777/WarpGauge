// @ts-ignore node types are not part of the browser build
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  clampText,
  formatSessionLabel,
  heatLevel,
  heatmapCellVisual,
  layoutPointLabels,
  truncateTextToWidth,
} from "./chartUtils";
import type { HeatmapCell } from "./types";

function parseTokens(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start < 0) return {};
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  const body = css.slice(open + 1, close);
  const tokens: Record<string, string> = {};
  for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})/g)) {
    tokens[match[1]] = match[2].toLowerCase();
  }
  return tokens;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => {
    const value = parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(background: string, foreground: string): number {
  const lighter = Math.max(luminance(background), luminance(foreground));
  const darker = Math.min(luminance(background), luminance(foreground));
  return (lighter + 0.05) / (darker + 0.05);
}

describe("chartUtils", () => {
  it("clamps and truncates long text", () => {
    expect(clampText("abcdefgh", 5)).toBe("abcd…");
    expect(clampText("abc", 5)).toBe("abc");
    expect(truncateTextToWidth("very-long-adapter-name@1", 60, 12)).toContain("…");
    expect(truncateTextToWidth("short", 200, 12)).toBe("short");
  });

  it("clamps right-edge labels and avoids collisions", () => {
    const labels = layoutPointLabels(
      [
        { id: "a", x: 660, y: 24, text: "very-long-right-edge-label" },
        { id: "b", x: 650, y: 24, text: "very-long-right-edge-label-2" },
      ],
      { left: 40, right: 680, top: 24, bottom: 200 },
    );
    expect(labels).toHaveLength(2);
    for (const label of labels) {
      expect(label.x).toBeLessThanOrEqual(680);
      expect(label.x).toBeGreaterThanOrEqual(40);
      expect(label.anchor).toBe("end");
    }
    const [first, second] = labels;
    expect(Math.abs(first.y - second.y)).toBeGreaterThan(10);
  });

  it("formats session timestamps completely", () => {
    expect(formatSessionLabel("2026-12-16T13:56:12.123Z")).toBe("12-16 13:56");
    expect(formatSessionLabel("short")).toBe("short");
  });

  it("maps heatmap cells to explicit status/classes", () => {
    expect(heatLevel(0.1)).toBe(0);
    expect(heatLevel(0.95)).toBe(4);
    const failed = heatmapCellVisual(
      {
        shape_id: "mha_base",
        dtype: "fp16",
        median_ms: 0.12,
        status: "failed",
        reason: "max_abs_diff exceeded",
        impl_id: "c".repeat(64),
        adapter_version: "adapter@1",
        failed_count: 1,
        total_count: 1,
        failure_rate: { total: 1, failed: 1, rate: 1 },
        sample_count: 500,
        source_record_hashes: [],
      },
      1,
    );
    expect(failed.rectClass).toContain("heat-failed");
    expect(failed.main).toBe("failed");
    expect(failed.second).toContain("max_abs");
    expect(failed.textClass).toContain("cell-text-failed");
    const missing: HeatmapCell = {
      shape_id: "mha_base",
      dtype: "bf16",
      median_ms: null,
      status: "not_available",
      reason: "no samples",
      impl_id: "c".repeat(64),
      adapter_version: "adapter@1",
      failed_count: 0,
      total_count: 0,
      failure_rate: { total: 0, failed: 0, rate: 0 },
      sample_count: 0,
      source_record_hashes: [],
    };
    expect(heatmapCellVisual(missing, 1).rectClass).toContain("heat-missing");
  });

  it("keeps heatmap token contrast at WCAG AA in both themes", () => {
    const css = readFileSync("src/styles.css", "utf-8");
    const light = parseTokens(css, ":root {");
    const dark = parseTokens(css, ':root[data-theme="dark"] {');
    for (const tokens of [light, dark]) {
      for (const level of [0, 1, 2, 3, 4]) {
        const ratio = contrast(
          tokens[`--heat-${level}`],
          tokens[`--heat-text-${level}`],
        );
        expect(ratio, `level ${level} contrast`).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrast(tokens["--heat-failed"], tokens["--heat-failed-text"]),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(tokens["--heat-missing"], tokens["--heat-missing-text"]),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
