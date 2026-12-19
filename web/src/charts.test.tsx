// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { ChartRenderer } from "./charts";
import type {
  ChartSpec,
  ComparisonData,
  HeatmapData,
  LineageData,
  ParetoData,
  RooflineData,
  StabilityData,
  Watermark,
} from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const watermark = {
  environment: "RTX 5060",
  env_id: "e".repeat(64),
  protocol_ids: ["f".repeat(64)],
  dtypes: ["fp32"],
  shapes: ["mha_base"],
  shape_ids: ["mha_base"],
  session_count: 1,
  date_count: 1,
  visibility: "local",
};

function baseChart<T>(
  chartType: string,
  title: string,
  data: T,
  extra: Partial<ChartSpec<T>> = {},
): ChartSpec<T> {
  return {
    schema_version: "chart_spec@1",
    chart_id: "a".repeat(64),
    chart_type: chartType,
    question: `${title} 问题`,
    title,
    component: "attention",
    metric: { name: "latency_ms", unit: "ms", direction: "lower_is_better" },
    status: "available",
    reason: null,
    watermark: watermark as unknown as Watermark,
    data,
    failure_points: [],
    source_record_hashes: ["b".repeat(64)],
    ...extra,
  };
}

async function renderChart(chart: ChartSpec<unknown>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ChartRenderer chart={chart} />);
  });
  return { container, root };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("charts", () => {
  it("numbers Pareto points with a key list to avoid overlapping labels", async () => {
    const chart = baseChart<ParetoData>("pareto", "Pareto", {
      dtype: "fp32",
      failure_rates: {},
      points: [
        {
          impl_id: "c".repeat(64),
          adapter_version: "very-long-adapter-name-that-overflows@1",
          visibility: "public",
          median_ms: 100,
          correctness: "passed",
          status: "available",
          reason: null,
          sample_count: 500,
          round_count: 5,
          failure_rate: { total: 5, failed: 0, rate: 0 },
          source_record_hashes: [],
        },
      ],
    });
    const { container, root } = await renderChart(chart);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("role")).toBe("group");
    expect(container.querySelector("svg[role='img']")).toBeNull();
    const indexText = container.querySelector("svg .point-index") as SVGTextElement;
    const point = container.querySelector("svg .point-good") as SVGCircleElement;
    expect(indexText.textContent).toBe("1");
    expect(Number(indexText.getAttribute("x"))).toBe(Number(point.getAttribute("cx")));
    const key = container.querySelector('[data-testid="pareto-key"]');
    expect(key?.textContent).toContain("very-long-adapter-name-that-overflows@1");
    expect(container.querySelector('[data-testid="chart-table-pareto"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="chart-table-pareto"]')?.textContent).toContain(
      "very-long-adapter-name-that-overflows@1",
    );
    act(() => root.unmount());
  });

  it("zooms and pans the Pareto horizontal axis to separate dense points", async () => {
    const chart = baseChart<ParetoData>("pareto", "Pareto", {
      dtype: "fp32",
      failure_rates: {},
      points: [
        {
          impl_id: "a".repeat(64),
          adapter_version: "fast@1",
          visibility: "public",
          median_ms: 0.05,
          correctness: "passed",
          status: "available",
          reason: null,
          sample_count: 500,
          round_count: 5,
          failure_rate: { total: 5, failed: 0, rate: 0 },
          source_record_hashes: [],
        },
        {
          impl_id: "b".repeat(64),
          adapter_version: "near@1",
          visibility: "public",
          median_ms: 0.06,
          correctness: "passed",
          status: "available",
          reason: null,
          sample_count: 500,
          round_count: 5,
          failure_rate: { total: 5, failed: 0, rate: 0 },
          source_record_hashes: [],
        },
        {
          impl_id: "c".repeat(64),
          adapter_version: "slow@1",
          visibility: "public",
          median_ms: 0.8,
          correctness: "passed",
          status: "available",
          reason: null,
          sample_count: 500,
          round_count: 5,
          failure_rate: { total: 5, failed: 0, rate: 0 },
          source_record_hashes: [],
        },
      ],
    });
    const { container, root } = await renderChart(chart);
    const rangeText = () =>
      container.querySelector('[data-testid="pareto-range"]')?.textContent ?? "";
    const initialRange = rangeText();
    const zoomIn = container.querySelector('[data-testid="pareto-zoom-in"]') as HTMLButtonElement;
    const zoomOut = container.querySelector('[data-testid="pareto-zoom-out"]') as HTMLButtonElement;
    const reset = container.querySelector('[data-testid="pareto-zoom-reset"]') as HTMLButtonElement;
    expect(zoomOut.disabled).toBe(true);
    expect(reset.disabled).toBe(true);
    await act(async () => {
      zoomIn.click();
    });
    const zoomedRange = rangeText();
    expect(zoomedRange).not.toBe(initialRange);
    expect(zoomOut.disabled).toBe(false);
    expect(reset.disabled).toBe(false);
    const panRight = container.querySelector('[data-testid="pareto-pan-right"]') as HTMLButtonElement;
    await act(async () => {
      panRight.click();
    });
    expect(rangeText()).not.toBe(zoomedRange);
    await act(async () => {
      reset.click();
    });
    expect(rangeText()).toBe(initialRange);
    expect(zoomOut.disabled).toBe(true);
    // Selecting a point outside the current zoom range recenters the view on it.
    const keySlow = container.querySelector('[data-testid="pareto-key-' + "c".repeat(64) + '"]') as HTMLButtonElement;
    await act(async () => {
      zoomIn.click();
    });
    await act(async () => {
      keySlow.click();
    });
    expect(container.querySelector('[data-testid="pareto-selection"]')?.textContent).toContain(
      "slow@1",
    );
    act(() => root.unmount());
  });

  it("renders comparison labels/CI without losing full names and supports selection", async () => {
    const chart = baseChart<ComparisonData>("comparison", "Comparison", {
      dtype: "fp32",
      series: [
        {
          impl_id: "c".repeat(64),
          adapter_version: "super-long-adapter-name-for-comparison@1",
          visibility: "public",
          median_ms: 0.1552,
          dispersion: { iqr: 0.01, mad: 0.005, std: 0.02 },
          confidence_interval: { lower: 0.1, upper: 0.2 },
          round_count: 5,
          sample_count: 500,
          status: "available",
          reason: null,
          source_record_hashes: [],
        },
      ],
    });
    const { container, root } = await renderChart(chart);
    expect(container.textContent).toContain("[0.1000, 0.2000]");
    expect(container.querySelector("svg .error-bar")).not.toBeNull();
    const selectable = container.querySelector("svg [role='button']") as SVGGElement;
    await act(async () => {
      selectable.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="comparison-selection"]')?.textContent).toContain(
      "super-long-adapter-name-for-comparison@1",
    );
    act(() => root.unmount());
  });

  it("renders failed heatmap cells with explicit text and reason, no role=img conflict", async () => {
    const chart = baseChart<HeatmapData>("heatmap", "Heatmap", {
      shape_ids: ["mha_base"],
      dtypes: ["fp16", "bf16"],
      impl_ids: ["c".repeat(64)],
      shape_definitions: {
        mha_base: { shape_id: "mha_base", B: 2, Hq: 8, Hkv: 8, Lq: 128, Lkv: 128, D: 64, causal: false },
      },
      cells: [
        {
          shape_id: "mha_base",
          dtype: "fp16",
          impl_id: "c".repeat(64),
          adapter_version: "adapter@1",
          median_ms: 0.1,
          status: "failed",
          reason: "max_abs_diff exceeded",
          failed_count: 1,
          total_count: 1,
          failure_rate: { total: 1, failed: 1, rate: 1 },
          sample_count: 500,
          source_record_hashes: [],
          visibility: "public",
        },
        {
          shape_id: "mha_base",
          dtype: "bf16",
          impl_id: "c".repeat(64),
          adapter_version: "adapter@1",
          median_ms: 0.2,
          status: "passed",
          reason: null,
          failed_count: 0,
          total_count: 1,
          failure_rate: { total: 1, failed: 0, rate: 0 },
          sample_count: 500,
          source_record_hashes: [],
          visibility: "public",
        },
      ],
    });
    const { container, root } = await renderChart(chart);
    expect(container.querySelector("svg")?.getAttribute("role")).toBe("group");
    expect(container.querySelector("svg[role='img']")).toBeNull();
    const failedCell = container.querySelector(".heat-failed");
    expect(failedCell).not.toBeNull();
    expect(container.textContent).toContain("failed");
    expect(container.textContent).toContain("max_abs_diff");
    const selectable = container.querySelector("svg [role='button']") as SVGGElement;
    await act(async () => {
      selectable.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="heatmap-selection"]')?.textContent).toContain(
      "max_abs_diff exceeded",
    );
    expect(container.querySelector('[data-testid="chart-table-heatmap"]')?.textContent).toContain(
      "max_abs_diff exceeded",
    );
    act(() => root.unmount());
  });

  it("splits heatmap by implementation, exposes shape definitions and legend", async () => {
    const implA = "a".repeat(64);
    const implB = "b".repeat(64);
    const chart = baseChart<HeatmapData>("heatmap", "Heatmap", {
      shape_ids: ["mha_base"],
      dtypes: ["fp32"],
      impl_ids: [implA, implB],
      shape_definitions: {
        mha_base: { shape_id: "mha_base", B: 2, Hq: 8, Hkv: 8, Lq: 128, Lkv: 128, D: 64, causal: false },
      },
      cells: [
        {
          shape_id: "mha_base",
          dtype: "fp32",
          impl_id: implA,
          adapter_version: "slow@1",
          median_ms: 0.5,
          status: "available",
          reason: null,
          failed_count: 0,
          total_count: 1,
          failure_rate: { total: 1, failed: 0, rate: 0 },
          sample_count: 500,
          source_record_hashes: [],
          visibility: "public",
        },
        {
          shape_id: "mha_base",
          dtype: "fp32",
          impl_id: implB,
          adapter_version: "fast@1",
          median_ms: 0.1,
          status: "available",
          reason: null,
          failed_count: 0,
          total_count: 1,
          failure_rate: { total: 1, failed: 0, rate: 0 },
          sample_count: 500,
          source_record_hashes: [],
          visibility: "public",
        },
      ],
    });
    const { container, root } = await renderChart(chart);
    expect(container.querySelector('[data-testid="heatmap-impl-select"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="heat-legend"]')?.textContent).toContain("failed");
    expect(container.querySelector('[data-testid="shape-definitions"]')?.textContent).toContain("Hq=8");
    expect(container.querySelector("svg")?.textContent).toContain("0.5000 ms");
    const select = container.querySelector(
      '[data-testid="heatmap-impl-select"]',
    ) as HTMLSelectElement;
    await act(async () => {
      select.value = implB;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector("svg")?.textContent).toContain("0.1000 ms");
    expect(container.querySelector("svg")?.textContent).not.toContain("0.5000 ms");
    act(() => root.unmount());
  });

  it("aligns comparison error bars to the bar center and sorts by median", async () => {
    const chart = baseChart<ComparisonData>("comparison", "Comparison", {
      dtype: "fp32",
      series: [
        {
          impl_id: "a".repeat(64),
          adapter_version: "slow@1",
          visibility: "public",
          median_ms: 0.8,
          dispersion: null,
          confidence_interval: { lower: 0.7, upper: 0.9 },
          round_count: 5,
          sample_count: 500,
          status: "available",
          reason: null,
          source_record_hashes: [],
        },
        {
          impl_id: "b".repeat(64),
          adapter_version: "fast@1",
          visibility: "public",
          median_ms: 0.2,
          dispersion: null,
          confidence_interval: { lower: 0.15, upper: 0.25 },
          round_count: 5,
          sample_count: 500,
          status: "available",
          reason: null,
          source_record_hashes: [],
        },
      ],
    });
    const { container, root } = await renderChart(chart);
    const rect = container.querySelector("svg .bar") as SVGRectElement;
    const errorLine = container.querySelector("svg .error-bar line") as SVGLineElement;
    const centerY = Number(rect.getAttribute("y")) + Number(rect.getAttribute("height")) / 2;
    expect(Number(errorLine.getAttribute("y1"))).toBeCloseTo(centerY, 5);
    expect(container.querySelector('[data-testid="comparison-legend"]')?.textContent).toContain(
      "95% CI",
    );
    const firstLabel = container.querySelector("svg .point-label")?.textContent;
    expect(firstLabel).toContain("fast@1");
    act(() => root.unmount());
  });

  it("truncates long lineage errors while keeping the full value in title and table", async () => {
    const longError = "a very long lineage error message ".repeat(8).trim();
    const chart = baseChart<LineageData>("lineage", "Lineage", {
      entries: [
        {
          run_id: "run-1",
          record_hash: "d".repeat(64),
          impl_id: "c".repeat(64),
          adapter_version: "long-adapter-name-for-lineage@1",
          status: "failed",
          started_at: "2026-12-16T00:00:00Z",
          dtype: "fp32",
          shape_id: "mha_base",
          visibility: "public",
          source_commit: null,
          build_artifact_id: null,
          env_fingerprint_id: "e".repeat(64),
          code_version: "git:test",
          view_id: "v".repeat(64),
          view_source_record_hashes: [],
          error_summary: { stage: "measure", code: "oom", message: longError },
        },
      ],
    });
    const { container, root } = await renderChart(chart);
    expect(container.querySelector("svg title")?.textContent).toContain(longError);
    expect(container.querySelector('[data-testid="chart-table-lineage"]')?.textContent).toContain(
      longError,
    );
    const svgTexts = Array.from(container.querySelectorAll("svg text")).map(
      (node) => node.textContent ?? "",
    );
    expect(svgTexts.some((text) => text.includes("…"))).toBe(true);
    const group = container.querySelector(".lineage-group") as HTMLDetailsElement | null;
    expect(group).not.toBeNull();
    expect(group?.open).toBe(false);
    expect(group?.querySelector("summary")?.textContent).toContain("long-adapter-name-for-lineage@1");
    act(() => root.unmount());
  });

  it("formats stability session labels and renders inaccessible-free group", async () => {
    const chart = baseChart<StabilityData>("stability", "Stability", {
      dtype: "fp32",
      visibility: { ["c".repeat(64)]: "public" },
      stability: {
        schema_version: "stability@1",
        status: "available",
        reason: null,
        session_count: 2,
        date_count: 2,
        dates: ["2026-12-15", "2026-12-16"],
        sessions: [
          "s1-2026-12-15T12:30:00Z",
          "s2-2026-12-16T13:56:00Z",
        ],
        impls: ["c".repeat(64)],
        rank_reversal_rate: 0,
        spearman: 1,
        kendall: 1,
        dispersion: null,
        confidence_interval: null,
        session_medians: {
          ["c".repeat(64)]: [
            {
              session: "s1-2026-12-15T12:30:00Z",
              date: "2026-12-15",
              median_ms: 0.15,
            },
            {
              session: "s2-2026-12-16T13:56:00Z",
              date: "2026-12-16",
              median_ms: 0.16,
            },
          ],
        },
        source_record_hashes: [],
      },
    });
    const { container, root } = await renderChart(chart);
    expect(container.querySelector("svg")?.getAttribute("role")).toBe("group");
    expect(container.textContent).toContain("12-15 12:30");
    expect(container.textContent).toContain("12-16 13:56");
    expect(container.querySelector('[data-testid="stability-legend"]')).not.toBeNull();
    act(() => root.unmount());
  });

  it("keeps roofline not_available reason visible", async () => {
    const chart = baseChart<RooflineData>(
      "roofline",
      "Roofline",
      { peak_bandwidth: null, achieved_bandwidth: null, sol_percent: null },
      { status: "not_available", reason: "peak_bandwidth not measured" },
    );
    const { container, root } = await renderChart(chart);
    expect(container.textContent).toContain("not_available");
    expect(container.textContent).toContain("peak_bandwidth not measured");
    act(() => root.unmount());
  });
});
