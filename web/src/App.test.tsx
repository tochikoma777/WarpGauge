// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import type {
  ChartSpec,
  ParetoData,
  RooflineData,
} from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const HASH = "a".repeat(64);

const pareto: ChartSpec<ParetoData> = {
  schema_version: "chart_spec@1",
  chart_id: HASH,
  chart_type: "pareto",
  question: "在正确性达标的前提下，哪个实现更快？",
  title: "速度 × 正确性 Pareto（fp32）",
  component: "attention",
  metric: { name: "latency_ms", unit: "ms", direction: "lower_is_better" },
  status: "available",
  reason: null,
  watermark: {
    environment: "RTX 5090",
    env_id: "e".repeat(64),
    protocol_ids: ["b".repeat(64)],
    dtypes: ["fp32"],
    shape_ids: ["mha_base"],
    session_count: 3,
    date_count: 1,
    visibility: "local",
  },
  data: {
    dtype: "fp32",
    points: [
      {
        impl_id: "c".repeat(64),
        adapter_version: "sdpa@1",
        visibility: "public",
        median_ms: 0.1552,
        correctness: "passed",
        status: "available",
        reason: null,
        sample_count: 500,
        round_count: 5,
        failure_rate: { total: 2, failed: 1, rate: 0.5 },
        source_record_hashes: ["d".repeat(64)],
      },
    ],
    failure_rates: {},
  },
  failure_points: [
    {
      run_id: "run-failed",
      record_hash: "f".repeat(64),
      impl_id: "c".repeat(64),
      adapter_version: "sdpa@1",
      status: "failed",
      error_summary: { stage: "measure", code: "oom", message: "out of memory" },
      visibility: "public",
    },
  ],
  source_record_hashes: ["d".repeat(64)],
};

const roofline: ChartSpec<RooflineData> = {
  schema_version: "chart_spec@1",
  chart_id: "b".repeat(64),
  chart_type: "roofline",
  question: "该 kernel 离硬件上限多远？",
  title: "Roofline / SOL",
  component: "attention",
  metric: null,
  status: "not_available",
  reason: "peak_bandwidth not measured",
  watermark: {
    environment: "RTX 5090",
    env_id: "e".repeat(64),
    protocol_ids: ["b".repeat(64)],
    dtypes: ["fp32"],
    shape_ids: ["mha_base"],
    session_count: 3,
    date_count: 1,
    visibility: "local",
  },
  data: {
    peak_bandwidth: null,
    achieved_bandwidth: null,
    sol_percent: null,
  },
  failure_points: [],
  source_record_hashes: [],
};

function stubFetch(payloads: Record<string, unknown>): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const path = String(input).split("?")[0];
      const body = payloads[path];
      return {
        ok: body !== undefined,
        json: async () => body,
      } as Response;
    }),
  );
}

async function renderApp(): Promise<{ container: HTMLDivElement; root: ReturnType<typeof createRoot> }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<App />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { container, root };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("App", () => {
  it("renders chart watermarks, failure points, export entry and unavailable state", async () => {
    stubFetch({
      "/runs": {
        runs: [
          {
            run_id: "run-1",
            record_hash: "d".repeat(64),
            impl_id: "c".repeat(64),
            adapter_version: "sdpa@1",
            status: "succeeded",
            started_at: "2026-12-11T10:00:00.000Z",
            dtype: "fp32",
            shape_id: "mha_base",
            component: "attention",
            visibility: "public",
          },
        ],
      },
      "/views": { views: [] },
      "/charts": { charts: [pareto, roofline] },
      "/environment": {
        gpu: "RTX 5090",
        driver: "1",
        pytorch: "2",
        triton: "3",
        sm: "12.0",
      },
    });

    const { container, root } = await renderApp();
    expect(container.textContent).toContain("WarpGauge · Attention 可视化");
    expect(
      container.querySelector('[data-testid="chart-watermark"]')?.textContent,
    ).toContain("RTX 5090");
    expect(
      container.querySelector('[data-testid="failure-points"]')?.textContent,
    ).toContain("out of memory");
    expect(container.querySelector('[data-testid="export-svg"]')).not.toBeNull();
    expect(container.textContent).toContain("not_available");
    expect(container.textContent).toContain("not_run");
    act(() => root.unmount());
  });

  it("shows the empty state when no runs exist", async () => {
    stubFetch({
      "/runs": { runs: [] },
      "/views": { views: [] },
      "/charts": { charts: [] },
    });

    const { container, root } = await renderApp();
    expect(container.querySelector('[data-testid="app-empty"]')).not.toBeNull();
    expect(container.textContent).toContain("warp-gauge run");
    act(() => root.unmount());
  });
});
