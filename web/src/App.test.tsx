// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import type {
  ChartSpec,
  Diagnosis,
  LineageData,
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

const lineage: ChartSpec<LineageData> = {
  schema_version: "chart_spec@1",
  chart_id: "7".repeat(64),
  chart_type: "lineage",
  question: "这个点来自哪些运行？",
  title: "测量血缘",
  component: "attention",
  metric: null,
  status: "available",
  reason: null,
  watermark: {
    environment: "RTX 5090",
    env_id: "e".repeat(64),
    protocol_ids: ["b".repeat(64)],
    dtypes: ["fp32"],
    shape_ids: ["mha_base"],
    session_count: 1,
    date_count: 1,
    visibility: "local",
  },
  data: {
    entries: [
      {
        run_id: "run-1",
        record_hash: "d".repeat(64),
        impl_id: "c".repeat(64),
        adapter_version: "sdpa@1",
        status: "succeeded",
        started_at: "2026-12-11T10:00:00.000Z",
        dtype: "fp32",
        shape_id: "mha_base",
        visibility: "public",
        source_commit: null,
        build_artifact_id: null,
        env_fingerprint_id: "e".repeat(64),
        code_version: "git:test",
        view_id: "v".repeat(64),
        view_source_record_hashes: [],
        error_summary: null,
      },
    ],
  },
  failure_points: [],
  source_record_hashes: ["d".repeat(64)],
};

const diagnosis: Diagnosis = {
  diag_id: "9".repeat(64),
  run_id: "diag-1",
  tool: "cuda_events",
  version: "2.11.0",
  window_filter: { kind: "post_warmup", iterations: 100 },
  metrics: { kernel_time_share: 0.87, launch_overhead_ms_per_iteration: 0.02 },
  rule_hits: [
    {
      rule_id: "launch_overhead",
      rule_version: "1",
      status: "matched",
      evidence_refs: ["metrics.launch_overhead_ms_per_iteration"],
      message: "launch/other overhead 0.020000 ms per iteration above threshold",
    },
  ],
  attribution: { summary: "kernel time share 0.8700; launch overhead matched" },
  replay_flags: { cache_cleared: false, clock_locked: false, replay: false },
  status: "available",
  reason: null,
  impl_id: "c".repeat(64),
  adapter_version: "sdpa@1",
  run_class: "timeline",
  run_status: "succeeded",
  visibility: "public",
  started_at: "2026-12-12T10:00:00.000Z",
  record_hash: "8".repeat(64),
  parent_run_id: "run-1",
};

const DEFAULT_PAYLOADS: Record<string, unknown> = {
  "/runs": { runs: [] },
  "/views": { views: [] },
  "/charts": { charts: [] },
  "/diagnosis": { diagnoses: [] },
  "/candidates": { candidates: [] },
  "/builds": { builds: [] },
  "/coverage": {
    component_count: 0,
    covered_count: 0,
    impl_count: 0,
    components: [],
  },
  "/environment": null,
  "/manifests": { manifests: [] },
  "/sources": { sources: [] },
};

function stubFetch(payloads: Record<string, unknown>) {
  const mock = vi.fn(async (input: string) => {
    const path = String(input).split("?")[0];
    const hasExplicit =
      Object.prototype.hasOwnProperty.call(payloads, path) ||
      Object.prototype.hasOwnProperty.call(DEFAULT_PAYLOADS, path);
    const body = Object.prototype.hasOwnProperty.call(payloads, path)
      ? payloads[path]
      : DEFAULT_PAYLOADS[path];
    return {
      ok: hasExplicit,
      status: hasExplicit ? 200 : 404,
      json: async () => body,
    } as Response;
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

async function renderApp(
  mode: "simple" | "detailed" = "detailed",
): Promise<{ container: HTMLDivElement; root: ReturnType<typeof createRoot> }> {
  try {
    localStorage.setItem("wg-view-mode", mode);
    window.history.replaceState({}, "", `/?mode=${mode}`);
  } catch {
    // ignore storage / history failures in jsdom
  }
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
  try {
    localStorage.clear();
    window.history.replaceState({}, "", "/");
    document.documentElement.removeAttribute("data-theme");
  } catch {
    // ignore storage cleanup in tests
  }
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
            run_class: "timing",
            status: "succeeded",
            started_at: "2026-12-11T10:00:00.000Z",
            dtype: "fp32",
            shape_id: "mha_base",
            component: "attention",
            visibility: "public",
          },
          {
            run_id: "diag-failed",
            record_hash: "6".repeat(64),
            impl_id: "c".repeat(64),
            adapter_version: "sdpa@1",
            run_class: "timeline",
            status: "failed",
            started_at: "2026-12-11T10:01:00.000Z",
            dtype: "fp32",
            shape_id: "mha_base",
            component: "attention",
            tool: "cuda_events",
            parent_run_id: "run-1",
            error_summary: {
              stage: "diagnose",
              code: "timeline_failed",
              message: "boom",
            },
            visibility: "public",
          },
        ],
      },
      "/views": { views: [] },
      "/charts": { charts: [pareto, roofline, lineage] },
      "/diagnosis": { diagnoses: [diagnosis] },
      "/candidates": {
        candidates: [
          {
            candidate_id: "1".repeat(64),
            source_url: "https://example.invalid/flash-attention",
            source_type: "github",
            fixed_commit: "2".repeat(40),
            license: "BSD-3-Clause",
            retrieved_at: "2026-12-12T00:00:00Z",
            hardware: "RTX 5090",
            dtype: "fp16",
            claimed_metrics: [],
            gate_status: "rejected",
            gate_reason: "binary wheel not available",
            gate_decided_at: "2026-12-12T00:00:00Z",
            gate_decided_by: "负责人",
            visibility: "public",
            extensions: {},
          },
        ],
      },
      "/builds": {
        builds: [
          {
            build_artifact_id: "3".repeat(64),
            candidate_id: "1".repeat(64),
            impl_id: "4".repeat(64),
            source_commit: "2".repeat(40),
            builder_digest: "sha256:" + "5".repeat(64),
            created_at: "2026-12-12T00:00:00Z",
            status: "skipped",
            build_mode: "binary",
            artifact_hash: null,
            reason: "no matching distribution",
            visibility: "public",
            candidate_gate_status: "rejected",
            extensions: {
              source_url: "https://github.com/example/kernels",
              entry_path: "kernel.py",
              entry_function: "gemm",
            },
          },
        ],
      },
      "/environment": {
        gpu: "RTX 5090",
        driver: "1",
        pytorch: "2",
        triton: "3",
        sm: "12.0",
      },
    });

    const { container, root } = await renderApp();
    expect(container.textContent).toContain("WarpGauge · Attention");
    expect(
      container.querySelector('[data-testid="app-environment"]')?.textContent,
    ).toContain("环境参数");
    expect(
      container.querySelector('[data-testid="app-environment"]')?.textContent,
    ).toContain("RTX 5090");
    expect(
      container.querySelector('[data-testid="app-watermark"]')?.textContent,
    ).toContain("测量水印");
    expect(
      container.querySelector('[data-testid="app-watermark"]')?.textContent,
    ).toContain("协议");
    expect(
      container.querySelector('[data-testid="chart-watermark"]')?.textContent,
    ).toContain("图表水印");
    expect(
      container.querySelector('[data-testid="chart-watermark"]')?.textContent,
    ).toContain("protocol");
    expect(
      container.querySelector('[data-testid="chart-watermark-details"]')?.textContent,
    ).toContain("RTX 5090");
    expect(
      container.querySelector('[data-testid="failure-points"]')?.textContent,
    ).toContain("out of memory");
    expect(container.querySelector('[data-testid="export-svg"]')).not.toBeNull();
    expect(container.textContent).toContain("not_available");
    expect(container.textContent).toContain("launch_overhead@1");
    expect(
      container.querySelector('[data-testid="diagnosis-attribution"]')?.textContent,
    ).toContain("kernel time share 0.8700");
    expect(container.querySelector('[data-testid="diagnosis-entry"]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="lineage-diagnosis-run-1"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="diagnostic-run-diag-failed"]')
        ?.textContent,
    ).toContain("boom");
    expect(
      container.querySelector('[data-testid="candidate-entry"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="candidate-gate-status"]')?.textContent,
    ).toContain("binary wheel not available");
    expect(
      container.querySelector('[data-testid="build-entry"]')?.textContent,
    ).toContain("no matching distribution");
    expect(
      container.querySelector('[data-testid="build-source"]')?.textContent,
    ).toContain("kernel.py");

    const drilldown = container.querySelector(
      '[data-testid="lineage-diagnosis-run-1"]',
    ) as HTMLButtonElement;
    await act(async () => {
      drilldown.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(
      container.querySelector('[data-testid="diagnosis-filter"]')?.textContent,
    ).toContain("run-1");
    expect(
      container.querySelector('[data-testid="run-diagnosis-run-1"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="diagnosis-entry"].selected')?.getAttribute(
        "data-parent-run-id",
      ),
    ).toBe("run-1");
    expect(
      container.querySelector('[data-testid="diagnosis-entry"].selected')?.getAttribute(
        "aria-current",
      ),
    ).toBe("true");
    const runDetailToggle = container.querySelector(
      '[data-testid="run-detail-toggle-run-1"]',
    ) as HTMLButtonElement;
    await act(async () => {
      runDetailToggle.click();
    });
    const lineageLink = container.querySelector(
      '[data-testid="run-lineage-run-1"]',
    ) as HTMLAnchorElement;
    await act(async () => {
      lineageLink.click();
    });
    expect(
      container.querySelector('[data-testid="lineage-entry-run-1"]')?.className,
    ).toContain("highlighted");
    act(() => root.unmount());
  });

  it("shows not_run when runs exist but no diagnosis was recorded", async () => {
    stubFetch({
      "/runs": {
        runs: [
          {
            run_id: "run-1",
            record_hash: "d".repeat(64),
            impl_id: "c".repeat(64),
            adapter_version: "sdpa@1",
            run_class: "timing",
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
      "/charts": { charts: [pareto] },
      "/diagnosis": { diagnoses: [] },
    });

    const { container, root } = await renderApp();
    expect(container.querySelector('[data-testid="diagnosis-not-run"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="candidates-empty"]')).not.toBeNull();
    expect(container.textContent).toContain("warp-gauge diagnose");
    act(() => root.unmount());
  });

  it("shows the KV Cache component label and keeps component selection isolated", async () => {
    stubFetch({
      "/runs": {
        runs: [
          {
            run_id: "run-kv",
            record_hash: "d".repeat(64),
            impl_id: "c".repeat(64),
            adapter_version: "triton_kv_cache@1",
            run_class: "timing",
            status: "succeeded",
            started_at: "2026-12-15T10:00:00.000Z",
            dtype: "fp32",
            shape_id: "kv_base",
            component: "kv_cache",
            visibility: "public",
          },
        ],
      },
      "/views": { views: [] },
      "/charts": {
        charts: [{ ...pareto, component: "kv_cache", title: "速度 × 正确性 Pareto（fp32）" }],
      },
    });

    const { container, root } = await renderApp();
    expect(container.textContent).toContain("WarpGauge · KV Cache");
    const select = container.querySelector(
      '[data-testid="component-select"]',
    ) as HTMLSelectElement;
    expect(select.textContent).toContain("KV Cache");
    act(() => root.unmount());
  });

  it("shows the Quantization component label", async () => {
    stubFetch({
      "/runs": {
        runs: [
          {
            run_id: "run-quant",
            record_hash: "d".repeat(64),
            impl_id: "c".repeat(64),
            adapter_version: "triton_quant_gemm@1",
            run_class: "timing",
            status: "succeeded",
            started_at: "2026-12-15T10:00:00.000Z",
            dtype: "fp32",
            shape_id: "quant_base",
            component: "quantization",
            visibility: "public",
          },
        ],
      },
      "/views": { views: [] },
      "/charts": {
        charts: [{ ...pareto, component: "quantization", title: "速度 × 正确性 Pareto（fp32）" }],
      },
    });

    const { container, root } = await renderApp();
    expect(container.textContent).toContain("WarpGauge · Quantization");
    act(() => root.unmount());
  });

  it("shows the MoE component label", async () => {
    stubFetch({
      "/runs": {
        runs: [
          {
            run_id: "run-moe",
            record_hash: "d".repeat(64),
            impl_id: "c".repeat(64),
            adapter_version: "triton_moe@1",
            run_class: "timing",
            status: "succeeded",
            started_at: "2026-12-15T10:00:00.000Z",
            dtype: "fp32",
            shape_id: "moe_base",
            component: "moe",
            visibility: "public",
          },
        ],
      },
      "/views": { views: [] },
      "/charts": {
        charts: [{ ...pareto, component: "moe", title: "速度 × 正确性 Pareto（fp32）" }],
      },
    });

    const { container, root } = await renderApp();
    expect(container.textContent).toContain("WarpGauge · MoE");
    act(() => root.unmount());
  });

  it("renders Nsight Compute diagnosis metrics and rule hits", async () => {
    const ncuDiagnosis: Diagnosis = {
      ...diagnosis,
      diag_id: "7".repeat(64),
      run_id: "diag-ncu",
      tool: "ncu",
      version: "NVIDIA (R) Nsight Compute Command Line Profiler",
      window_filter: { kind: "profiled_launch", launch_count: 1, set: "basic" },
      metrics: {
        kernel_name: "_attention_fwd",
        duration_ms: 0.121984,
        compute_sm_throughput_pct: 14.6,
        memory_throughput_pct: 25.33,
        achieved_occupancy_pct: 8.33,
      },
      rule_hits: [
        {
          rule_id: "sm_throughput",
          rule_version: "1",
          status: "matched",
          evidence_refs: ["metrics.compute_sm_throughput_pct"],
          message: "Compute (SM) throughput 14.60% below threshold 60%",
        },
      ],
      attribution: {
        summary: "kernel _attention_fwd duration 0.1220 ms; matched: sm_throughput",
      },
      run_class: "profiling",
    };
    stubFetch({
      "/runs": {
        runs: [
          {
            run_id: "run-1",
            record_hash: "d".repeat(64),
            impl_id: "c".repeat(64),
            adapter_version: "sdpa@1",
            run_class: "timing",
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
      "/charts": { charts: [pareto] },
      "/diagnosis": { diagnoses: [ncuDiagnosis] },
      "/candidates": { candidates: [] },
      "/builds": { builds: [] },
      "/environment": { gpu: "RTX 5060", driver: "1", pytorch: "2", triton: "3", sm: "12.0" },
    });

    const { container, root } = await renderApp();
    expect(container.textContent).toContain("ncu");
    expect(container.textContent).toContain("sm_throughput@1");
    expect(
      container.querySelector('[data-testid="diagnosis-metrics"]')?.textContent,
    ).toContain("duration_ms=0.121984");
    expect(
      container.querySelector('[data-testid="diagnosis-attribution"]')?.textContent,
    ).toContain("_attention_fwd");
    act(() => root.unmount());
  });

  it("shows the Sampling v2 component label", async () => {
    stubFetch({
      "/runs": {
        runs: [
          {
            run_id: "run-sampling-v2",
            record_hash: "d".repeat(64),
            impl_id: "c".repeat(64),
            adapter_version: "triton_sampling_v2@1",
            run_class: "timing",
            status: "succeeded",
            started_at: "2026-12-15T10:00:00.000Z",
            dtype: "fp32",
            shape_id: "sample_v2_mixed",
            component: "sampling_v2",
            visibility: "public",
          },
        ],
      },
      "/views": { views: [] },
      "/charts": {
        charts: [{ ...pareto, component: "sampling_v2", title: "速度 × 正确性 Pareto（fp32）" }],
      },
    });

    const { container, root } = await renderApp();
    expect(container.textContent).toContain("WarpGauge · Sampling v2");
    act(() => root.unmount());
  });

  it("renders coverage map, local CUDA details, rule guidance and report export controls", async () => {
    stubFetch({
      "/runs": {
        runs: [
          {
            run_id: "run-1",
            record_hash: "d".repeat(64),
            impl_id: "c".repeat(64),
            adapter_version: "local_cuda@1",
            run_class: "timing",
            status: "succeeded",
            started_at: "2026-12-16T10:00:00.000Z",
            dtype: "fp32",
            shape_id: "act_4d_base",
            component: "attention",
            visibility: "public",
          },
        ],
      },
      "/views": { views: [] },
      "/charts": { charts: [pareto] },
      "/diagnosis": { diagnoses: [diagnosis] },
      "/candidates": {
        candidates: [
          {
            candidate_id: "1".repeat(64),
            source_url: "local://example",
            source_type: "local",
            fixed_commit: "2".repeat(40),
            license: "Apache-2.0",
            retrieved_at: "2026-12-16T00:00:00Z",
            hardware: "RTX 5060",
            dtype: "fp32",
            claimed_metrics: [
              {
                name: "latency_ms",
                value: 0.01,
                reproduction_status: "unreproduced",
              },
            ],
            gate_status: "approved",
            gate_reason: null,
            gate_decided_at: "2026-12-16T00:00:00Z",
            gate_decided_by: "负责人",
            visibility: "private",
            extensions: {},
          },
        ],
      },
      "/builds": {
        builds: [
          {
            build_artifact_id: "3".repeat(64),
            candidate_id: "1".repeat(64),
            impl_id: "4".repeat(64),
            source_commit: "2".repeat(40),
            builder_digest: "sha256:" + "5".repeat(64),
            created_at: "2026-12-16T00:00:00Z",
            status: "built",
            build_mode: "source",
            artifact_hash: "6".repeat(64),
            reason: null,
            visibility: "private",
            candidate_gate_status: "approved",
            extensions: {
              local_cuda: {
                mode: "source",
                binding_mode: "generated",
                entry_function: "silu_entry",
                reproducibility: "source_build",
                module_name: "wg_local_test",
                source_tree_hash: "7".repeat(64),
                toolchain: { version: "12.8.0" },
              },
            },
          },
        ],
      },
      "/coverage": {
        component_count: 2,
        covered_count: 1,
        impl_count: 1,
        components: [
          {
            component: "attention",
            covered: true,
            impl_count: 1,
            run_count: 1,
            succeeded: 1,
            failed: 0,
            impls: [
              {
                impl_id: "c".repeat(64),
                adapter_version: "local_cuda@1",
                visibility: "public",
                succeeded: 1,
                failed: 0,
                status: "covered",
                dtypes: ["fp32"],
                shapes: ["act_4d_base"],
              },
            ],
          },
          {
            component: "gemm",
            covered: false,
            impl_count: 0,
            run_count: 0,
            succeeded: 0,
            failed: 0,
            impls: [],
          },
        ],
      },
      "/environment": {
        gpu: "RTX 5060",
        driver: "591.86",
        pytorch: "2.11.0+cu128",
        triton: "3.6.0",
        sm: "12.0",
      },
    });

    const { container, root } = await renderApp();
    expect(container.querySelector('[data-testid="coverage-panel"]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="coverage-summary"]')?.textContent,
    ).toContain("1 / 2");
    expect(
      container.querySelector('[data-testid="build-local-cuda"]')?.textContent,
    ).toContain("source_build");
    expect(
      container.querySelector('[data-testid="candidate-claims"]')?.textContent,
    ).toContain("unreproduced");
    expect(container.querySelector('[data-testid="rule-guide-panel"]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="rule-doc-kernel_time_share"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="rule-guidance-launch_overhead"]')
        ?.textContent,
    ).toContain("查看规则指引与下一步");
    expect(container.querySelector('[data-testid="export-report"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="theme-toggle"]')).not.toBeNull();

    const gemmCard = container.querySelector(
      '[data-testid="coverage-gemm"]',
    ) as HTMLButtonElement;
    await act(async () => {
      gemmCard.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.textContent).toContain("WarpGauge · GEMM");
    act(() => root.unmount());
  });

  it("supports build log viewing, retest links and chart point drilldown", async () => {
    const buildId = "3".repeat(64);
    stubFetch({
      "/runs": {
        runs: [
          {
            run_id: "run-1",
            record_hash: "d".repeat(64),
            impl_id: "c".repeat(64),
            adapter_version: "local_cuda@1",
            run_class: "timing",
            status: "succeeded",
            started_at: "2026-12-16T10:00:00.000Z",
            dtype: "fp32",
            shape_id: "act_4d_base",
            component: "attention",
            visibility: "public",
          },
        ],
      },
      "/views": { views: [] },
      "/charts": { charts: [pareto] },
      "/diagnosis": { diagnoses: [diagnosis] },
      "/candidates": {
        candidates: [
          {
            candidate_id: "1".repeat(64),
            source_url: "local://example",
            source_type: "local",
            fixed_commit: "2".repeat(40),
            license: "Apache-2.0",
            retrieved_at: "2026-12-16T00:00:00Z",
            hardware: "RTX 5060",
            dtype: "fp32",
            claimed_metrics: [
              { name: "latency_ms", value: 0.01, reproduction_status: "unreproduced" },
            ],
            gate_status: "approved",
            gate_reason: null,
            gate_decided_at: "2026-12-16T00:00:00Z",
            gate_decided_by: "负责人",
            visibility: "private",
            extensions: {},
          },
        ],
      },
      "/builds": {
        builds: [
          {
            build_artifact_id: buildId,
            candidate_id: "1".repeat(64),
            impl_id: "4".repeat(64),
            source_commit: "2".repeat(40),
            builder_digest: "sha256:" + "5".repeat(64),
            created_at: "2026-12-16T00:00:00Z",
            status: "built",
            build_mode: "source",
            artifact_hash: "6".repeat(64),
            reason: null,
            visibility: "private",
            candidate_gate_status: "approved",
            extensions: {
              local_cuda: {
                mode: "source",
                binding_mode: "generated",
                entry_function: "silu_entry",
                reproducibility: "source_build",
                module_name: "wg_local_test",
                source_tree_hash: "7".repeat(64),
                toolchain: { version: "12.8.0" },
              },
            },
          },
        ],
      },
      [`/builds/${buildId}/log`]: {
        build_artifact_id: buildId,
        filename: "build.log",
        available: true,
        reason: null,
        content: "$ nvcc silu.cu\nbuild ok\n",
        size_bytes: 24,
        truncated: false,
        visibility: "private",
      },
      "/coverage": {
        component_count: 2,
        covered_count: 1,
        impl_count: 1,
        components: [],
      },
      "/environment": {
        gpu: "RTX 5060",
        driver: "591.86",
        pytorch: "2.11.0+cu128",
        triton: "3.6.0",
        sm: "12.0",
      },
    });

    const { container, root } = await renderApp();
    expect(
      container.querySelector('[data-testid="candidate-meta"]')?.textContent,
    ).toContain("Apache-2.0");
    expect(
      container.querySelector('[data-testid="retest-link-launch_overhead-comparison"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="retest-links-hit-launch_overhead"]')?.textContent,
    ).toContain("逐实现对比");

    const toggle = container.querySelector(
      `[data-testid="build-log-toggle-${buildId}"]`,
    ) as HTMLButtonElement;
    await act(async () => {
      toggle.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(
      container.querySelector('[data-testid="build-log"]')?.textContent,
    ).toContain("nvcc silu.cu");
    expect(
      container.querySelector(`[data-testid="build-log-download-${buildId}"]`),
    ).not.toBeNull();

    const point = container.querySelector(
      '[data-testid="chart-pareto"] svg [role="button"]',
    ) as SVGGElement;
    await act(async () => {
      point.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(
      container.querySelector('[data-testid="pareto-selection"]')?.textContent,
    ).toContain("sdpa@1");
    expect(
      container.querySelector('[data-testid="pareto-selection"] a[href="#rule-guide-panel"]'),
    ).not.toBeNull();
    act(() => root.unmount());
  });


  it("refetches only charts on component switch and announces feedback", async () => {
    const mock = stubFetch({
      "/runs": {
        runs: [
          {
            run_id: "run-a",
            record_hash: "d".repeat(64),
            impl_id: "c".repeat(64),
            adapter_version: "sdpa@1",
            run_class: "timing",
            status: "succeeded",
            started_at: "2026-12-11T10:00:00.000Z",
            dtype: "fp32",
            shape_id: "mha_base",
            component: "attention",
            visibility: "public",
          },
        ],
      },
      "/charts": { charts: [pareto] },
      "/coverage": {
        component_count: 2,
        covered_count: 2,
        impl_count: 2,
        components: [
          {
            component: "attention",
            covered: true,
            impl_count: 1,
            run_count: 1,
            succeeded: 1,
            failed: 0,
            impls: [],
          },
          {
            component: "gemm",
            covered: true,
            impl_count: 1,
            run_count: 1,
            succeeded: 1,
            failed: 0,
            impls: [],
          },
        ],
      },
    });
    const { container, root } = await renderApp();
    mock.mockClear();
    const gemmCard = container.querySelector('[data-testid="coverage-gemm"]') as HTMLButtonElement;
    await act(async () => {
      gemmCard.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const urls = mock.mock.calls.map((call) => String(call[0]));
    expect(urls).toEqual(["/charts?component=gemm&include_private=true"]);
    expect(
      container.querySelector('[data-testid="component-feedback"]')?.textContent,
    ).toContain("GEMM");
    expect(container.textContent).toContain("WarpGauge · GEMM");
    act(() => root.unmount());
  });

  it("shows section errors instead of silent empty data and retries", async () => {
    let failCandidates = true;
    const mock = vi.fn(async (input: string) => {
      const path = String(input).split("?")[0];
      if (path === "/candidates" && failCandidates) {
        return { ok: false, status: 500, json: async () => ({}) } as Response;
      }
      const body = Object.prototype.hasOwnProperty.call(DEFAULT_PAYLOADS, path)
        ? DEFAULT_PAYLOADS[path]
        : { runs: [] };
      return { ok: true, status: 200, json: async () => body } as Response;
    });
    vi.stubGlobal("fetch", mock);
    const { container, root } = await renderApp();
    expect(container.querySelector('[data-testid="candidates-error"]')?.textContent).toContain(
      "读取候选记录失败",
    );
    expect(container.querySelector('[data-testid="candidates-empty"]')).toBeNull();
    expect(container.querySelector('[data-testid="retry-candidates"]')).not.toBeNull();
    failCandidates = false;
    await act(async () => {
      (container.querySelector('[data-testid="retry-candidates"]') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[data-testid="candidates-error"]')).toBeNull();
    expect(container.querySelector('[data-testid="candidates-empty"]')).not.toBeNull();
    act(() => root.unmount());
  });

  it("shows loading state with aria-busy while charts are pending", async () => {
    let resolveCharts: (value: Response) => void = () => {};
    const chartsPromise = new Promise<Response>((resolve) => {
      resolveCharts = resolve;
    });
    const mock = vi.fn(async (input: string) => {
      const path = String(input).split("?")[0];
      if (path === "/charts") return chartsPromise;
      if (path === "/runs") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ runs: [] }),
        } as Response;
      }
      const body = Object.prototype.hasOwnProperty.call(DEFAULT_PAYLOADS, path)
        ? DEFAULT_PAYLOADS[path]
        : null;
      return { ok: true, status: 200, json: async () => body } as Response;
    });
    vi.stubGlobal("fetch", mock);
    localStorage.setItem("wg-view-mode", "detailed");
    window.history.replaceState({}, "", "/?mode=detailed");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<App />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[data-testid="charts-loading"]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="charts-loading"]')?.getAttribute("aria-busy"),
    ).toBe("true");
    await act(async () => {
      resolveCharts({
        ok: true,
        status: 200,
        json: async () => ({ charts: [pareto] }),
      } as Response);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[data-testid="charts-loading"]')).toBeNull();
    expect(container.querySelector('[data-testid="chart-pareto"]')).not.toBeNull();
    act(() => root.unmount());
  });

  it("collapses rule guide by default as a single-open accordion", async () => {
    stubFetch({
      "/runs": {
        runs: [
          {
            run_id: "run-1",
            record_hash: "d".repeat(64),
            impl_id: "c".repeat(64),
            adapter_version: "sdpa@1",
            run_class: "timing",
            status: "succeeded",
            started_at: "2026-12-11T10:00:00.000Z",
            dtype: "fp32",
            shape_id: "mha_base",
            component: "attention",
            visibility: "public",
          },
        ],
      },
      "/charts": { charts: [pareto] },
      "/diagnosis": { diagnoses: [diagnosis] },
    });
    const { container, root } = await renderApp();
    const reads = Array.from(
      container.querySelectorAll('[data-testid^="rule-doc-"]'),
    ) as HTMLDetailsElement[];
    expect(reads.length).toBe(5);
    expect(reads.every((item) => !item.open)).toBe(true);
    expect(
      container.querySelector('[data-testid="rule-guidance-launch_overhead"]'),
    ).not.toBeNull();
    act(() => root.unmount());
  });

  it("copies candidate commit via clipboard helper with live status", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    stubFetch({
      "/candidates": {
        candidates: [
          {
            candidate_id: "1".repeat(64),
            source_url: "local://example",
            source_type: "local",
            fixed_commit: "2".repeat(40),
            license: "Apache-2.0",
            retrieved_at: "2026-12-16T00:00:00Z",
            hardware: "RTX 5060",
            dtype: "fp32",
            claimed_metrics: [],
            gate_status: "approved",
            gate_reason: null,
            gate_decided_at: "2026-12-16T00:00:00Z",
            gate_decided_by: "负责人",
            visibility: "private",
            extensions: {},
          },
        ],
      },
    });
    const { container, root } = await renderApp();
    const copyButton = container.querySelector(
      `[data-testid="copy-commit-${"1".repeat(64)}"]`,
    ) as HTMLButtonElement;
    await act(async () => {
      copyButton.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(writeText).toHaveBeenCalledWith("2".repeat(40));
    expect(container.querySelector('[data-testid="copy-status"]')?.textContent).toContain(
      "已复制完整 commit",
    );
    act(() => root.unmount());
  });

  it("resolves auto theme through data-theme and cycles actions", async () => {
    stubFetch({});
    const { container, root } = await renderApp();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    const toggle = container.querySelector('[data-testid="theme-toggle"]') as HTMLButtonElement;
    await act(async () => {
      toggle.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    await act(async () => {
      toggle.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(toggle.textContent).toContain("切换主题：深色");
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

  it("deduplicates failed KPI, shows accessible coverage manifest details and run details", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const timingRun = {
      run_id: "run-ok",
      record_hash: "d".repeat(64),
      impl_id: "c".repeat(64),
      adapter_version: "sdpa@1",
      run_class: "timing",
      status: "succeeded",
      started_at: "2026-12-11T10:00:00.000Z",
      dtype: "fp32",
      shape_id: "mha_base",
      component: "attention",
      visibility: "public",
      source_commit: "9".repeat(40),
      build_artifact_id: "8".repeat(64),
    };
    stubFetch({
      "/runs": {
        runs: [
          timingRun,
          {
            ...timingRun,
            run_id: "run-failed",
            record_hash: "f".repeat(64),
            status: "failed",
            error_summary: { stage: "measure", code: "oom", message: "out of memory" },
          },
          {
            ...timingRun,
            run_id: "diag-failed",
            record_hash: "7".repeat(64),
            run_class: "timeline",
            status: "failed",
            error_summary: { stage: "diagnose", code: "timeline_failed", message: "boom" },
          },
        ],
      },
      "/charts": { charts: [pareto, { ...pareto, chart_id: "2".repeat(64) }] },
      "/diagnosis": { diagnoses: [{ ...diagnosis, parent_run_id: "run-ok" }] },
      "/coverage": {
        component_count: 1,
        covered_count: 1,
        impl_count: 1,
        components: [
          {
            component: "attention",
            covered: true,
            impl_count: 1,
            run_count: 1,
            succeeded: 1,
            failed: 0,
            impls: [
              {
                impl_id: "c".repeat(64),
                adapter_version: "sdpa@1",
                visibility: "public",
                succeeded: 1,
                failed: 0,
                status: "covered",
                dtypes: ["fp32"],
                shapes: ["mha_base"],
              },
            ],
          },
        ],
      },
      "/manifests": {
        manifests: [
          {
            impl_id: "c".repeat(64),
            manifest: {
              name: "SDPA Math",
              language: "python",
              visibility: "public",
              license: {
                spdx_id: "MIT",
                redistribution: "allowed",
                result_publication: "allowed",
              },
              source_url: "https://example.invalid/sdpa",
            },
          },
        ],
      },
      "/environment": null,
    });
    const { container, root } = await renderApp();
    const failCard = Array.from(container.querySelectorAll(".stat-card")).find(
      (card) => card.querySelector(".stat-label")?.textContent === "失败保留",
    );
    expect(failCard?.querySelector("strong")?.textContent).toBe("2");
    expect(failCard?.textContent).toContain("timing 失败 1 · 诊断失败 1");
    expect(container.querySelector('[data-testid="kpi-explanation"]')?.textContent).toContain(
      "唯一 run_id",
    );
    expect(container.querySelector('[data-testid="diagnosis-summary"]')?.textContent).toContain(
      "可用诊断 1 条",
    );

    const implChip = container.querySelector(
      '[data-testid="impl-chip-c'.concat("c".repeat(63), '"]'),
    ) as HTMLButtonElement;
    await act(async () => {
      implChip.click();
    });
    const detail = container.querySelector('[data-testid="impl-detail-panel"]');
    expect(detail?.textContent).toContain("SDPA Math");
    expect(detail?.textContent).toContain("MIT");
    expect(detail?.textContent).toContain("c".repeat(64));
    const copyImpl = container.querySelector('[data-testid="copy-impl-id"]') as HTMLButtonElement;
    await act(async () => {
      copyImpl.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(writeText).toHaveBeenCalledWith("c".repeat(64));

    const toggle = container.querySelector(
      '[data-testid="run-detail-toggle-run-ok"]',
    ) as HTMLButtonElement;
    await act(async () => {
      toggle.click();
    });
    const runDetail = container.querySelector('[data-testid="run-detail-run-ok"]');
    expect(runDetail?.textContent).toContain("SDPA Math");
    expect(runDetail?.textContent).toContain("9".repeat(40));
    expect(container.querySelector('[data-testid="run-no-diagnosis-run-failed"]')?.textContent).toContain(
      "暂无诊断记录",
    );
    const diagnosisButton = container.querySelector(
      '[data-testid="run-diagnosis-run-ok"]',
    ) as HTMLButtonElement;
    expect(diagnosisButton.textContent).toContain("查看诊断");
    await act(async () => {
      diagnosisButton.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[data-testid="diagnosis-filter"]')?.textContent).toContain(
      "run-ok",
    );
    act(() => root.unmount());
  });

  it("shows dtype scope toolbar and candidate gate/visibility filters", async () => {
    const runs = [
      {
        run_id: "run-fp32",
        record_hash: "d".repeat(64),
        impl_id: "c".repeat(64),
        adapter_version: "sdpa@1",
        run_class: "timing",
        status: "succeeded",
        started_at: "2026-12-11T10:00:00.000Z",
        dtype: "fp32",
        shape_id: "mha_base",
        component: "attention",
        visibility: "public",
      },
      {
        run_id: "run-bf16",
        record_hash: "e".repeat(64),
        impl_id: "b".repeat(64),
        adapter_version: "triton@1",
        run_class: "timing",
        status: "succeeded",
        started_at: "2026-12-12T10:00:00.000Z",
        dtype: "bf16",
        shape_id: "mha_base",
        component: "attention",
        visibility: "public",
      },
    ];
    const candidateBase = {
      source_url: "local://example",
      source_type: "local",
      fixed_commit: "2".repeat(40),
      license: "Apache-2.0",
      retrieved_at: "2026-12-16T00:00:00Z",
      hardware: "RTX 5060",
      dtype: "fp32",
      claimed_metrics: [],
      gate_reason: null,
      gate_decided_at: "2026-12-16T00:00:00Z",
      gate_decided_by: "负责人",
      extensions: {},
    };
    stubFetch({
      "/runs": { runs },
      "/charts": {
        charts: [
          {
            ...pareto,
            data: {
              ...pareto.data,
              dtype_scope: {
                selected: "fp32",
                available: ["bf16", "fp32"],
                primary: "fp32",
                impl_count_selected: 1,
                impl_count_total: 2,
              },
            },
          },
        ],
      },
      "/candidates": {
        candidates: [
          { ...candidateBase, candidate_id: "1".repeat(64), gate_status: "approved", visibility: "public" },
          { ...candidateBase, candidate_id: "2".repeat(64), gate_status: "rejected", visibility: "private" },
        ],
      },
      "/environment": null,
    });
    const { container, root } = await renderApp();
    const dtypeSelect = container.querySelector(
      '[data-testid="dtype-select"]',
    ) as HTMLSelectElement;
    expect(dtypeSelect).not.toBeNull();
    expect(Array.from(dtypeSelect.options).map((option) => option.value)).toEqual([
      "bf16",
      "fp32",
    ]);
    expect(container.querySelector('[data-testid="dtype-scope"]')?.textContent).toContain(
      "1 / 2 个实现",
    );
    expect(container.querySelectorAll('[data-testid="candidate-item-1'.concat("1".repeat(63), '"]')).length).toBe(1);
    const gateFilter = container.querySelector(
      '[data-testid="candidate-gate-filter"]',
    ) as HTMLSelectElement;
    await act(async () => {
      gateFilter.value = "rejected";
      gateFilter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="candidate-filter-count"]')?.textContent).toContain(
      "显示 1 / 2",
    );
    expect(container.querySelector('[data-testid="candidate-gate-status"]')?.textContent).toContain(
      "rejected",
    );
    act(() => root.unmount());
  });
});
