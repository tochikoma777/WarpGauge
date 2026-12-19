// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { buildReportHtml } from "./report";
import type { BuildArtifact, Candidate, ChartSpec, Run, ViewMetric } from "./types";

const run: Run = {
  run_id: "run-1",
  record_hash: "a".repeat(64),
  impl_id: "b".repeat(64),
  adapter_version: "local_cuda@1",
  run_class: "timing",
  status: "succeeded",
  started_at: "2026-12-16T00:00:00.000Z",
  dtype: "fp32",
  shape_id: "m3",
  component: "attention",
  visibility: "public",
};

const failedRun: Run = {
  ...run,
  run_id: "run-failed",
  record_hash: "c".repeat(64),
  status: "failed",
  error_summary: { stage: "measure", code: "oom", message: "out of memory" },
};

const privateRun: Run = {
  ...run,
  run_id: "run-private",
  record_hash: "9".repeat(64),
  adapter_version: "private_cuda@9",
  visibility: "private",
};

const chart: ChartSpec<unknown> = {
  schema_version: "chart_spec@1",
  chart_id: "d".repeat(64),
  chart_type: "pareto",
  question: "在正确性达标的前提下，哪个实现更快？",
  title: "速度 × 正确性 Pareto（fp32）",
  component: "attention",
  metric: { name: "latency_ms", unit: "ms", direction: "lower_is_better" },
  status: "available",
  reason: null,
  watermark: {
    environment: "RTX 5060",
    env_id: "e".repeat(64),
    protocol_ids: ["f".repeat(64)],
    dtypes: ["fp32"],
    shape_ids: ["mha_base"],
    session_count: 1,
    date_count: 1,
    visibility: "public_only",
  },
  data: {
    dtype: "fp32",
    points: [
      {
        impl_id: "b".repeat(64),
        adapter_version: "local_cuda@1",
        visibility: "public",
        median_ms: 0.1552,
        correctness: "passed",
        status: "available",
        reason: null,
        sample_count: 500,
        round_count: 5,
        failure_rate: { total: 5, failed: 0, rate: 0 },
        source_record_hashes: ["a".repeat(64)],
      },
      {
        impl_id: "8".repeat(64),
        adapter_version: "private_cuda@9",
        visibility: "private",
        median_ms: 0.01,
        correctness: "passed",
        status: "available",
        reason: null,
        sample_count: 500,
        round_count: 5,
        failure_rate: { total: 5, failed: 0, rate: 0 },
        source_record_hashes: ["9".repeat(64)],
      },
    ],
    failure_rates: {},
  },
  failure_points: [
    {
      run_id: "run-failed",
      record_hash: "c".repeat(64),
      impl_id: "b".repeat(64),
      adapter_version: "local_cuda@1",
      status: "failed",
      error_summary: { stage: "measure", code: "oom", message: "out of memory" },
      visibility: "public",
    },
    {
      run_id: "run-private-fail",
      record_hash: "7".repeat(64),
      impl_id: "8".repeat(64),
      adapter_version: "private_cuda@9",
      status: "failed",
      error_summary: { stage: "measure", code: "secret", message: "private failure secret" },
      visibility: "private",
    },
  ],
  source_record_hashes: ["a".repeat(64)],
};

const view: ViewMetric = {
  view_id: "v".repeat(64),
  value: 0.1552,
  status: "available",
  reason: null,
  round_count: 5,
  sample_count: 500,
  dispersion: { iqr: 0.02, mad: 0.01, std: 0.03 },
  confidence_interval: { lower: 0.1, upper: 0.2 },
  source_record_hashes: ["a".repeat(64)],
  extensions: { impl_id: "b".repeat(64), component: "attention" },
};

const candidate: Candidate = {
  candidate_id: "1".repeat(64),
  source_url: "local://test",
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
  visibility: "public",
  extensions: {},
};

const privateCandidate: Candidate = {
  ...candidate,
  candidate_id: "f".repeat(64),
  source_url: "secret://private-candidate",
  visibility: "private",
};

const build: BuildArtifact = {
  build_artifact_id: "3".repeat(64),
  candidate_id: candidate.candidate_id,
  impl_id: "b".repeat(64),
  source_commit: "2".repeat(40),
  builder_digest: "sha256:" + "4".repeat(64),
  created_at: "2026-12-16T00:00:00Z",
  status: "built",
  build_mode: "source",
  artifact_hash: "5".repeat(64),
  reason: null,
  visibility: "public",
  candidate_gate_status: "approved",
  extensions: {
    local_cuda: {
      mode: "source",
      binding_mode: "generated",
      reproducibility: "source_build",
      module_name: "wg_local_test",
    },
  },
};

function basePayload() {
  return {
    component: "attention",
    views: [view],
    runs: [run, failedRun, privateRun],
    charts: [chart],
    diagnoses: [],
    candidates: [candidate, privateCandidate],
    builds: [build],
    coverage: {
      component_count: 2,
      covered_count: 1,
      impl_count: 1,
      components: [
        {
          component: "attention",
          covered: true,
          impl_count: 1,
          run_count: 2,
          succeeded: 1,
          failed: 1,
          impls: [
            {
              impl_id: run.impl_id,
              adapter_version: run.adapter_version,
              visibility: "public" as const,
              succeeded: 1,
              failed: 1,
              status: "covered" as const,
              dtypes: ["fp32"],
              shapes: ["m3"],
            },
          ],
        },
      ],
    },
    environment: {
      gpu: "RTX 5060",
      driver: "591.86",
      pytorch: "2.11.0+cu128",
      triton: "3.6.0",
      sm: "12.0",
    },
    generatedAt: "2026-12-16T12:00:00.000Z",
  };
}

describe("buildReportHtml", () => {
  it("builds a citable public report with measurements, charts and unreproduced claims", () => {
    const html = buildReportHtml(basePayload());
    expect(html).toContain("WarpGauge · Attention 可引用测量报告");
    expect(html).toContain("run-1");
    expect(html).toContain("a".repeat(64));
    expect(html).toContain("out of memory");
    expect(html).toContain("d".repeat(64));
    expect(html).toContain("unreproduced");
    expect(html).toContain("wg_local_test");
    expect(html).toContain("RTX 5060");
    expect(html).toContain("公开导出（已过滤 private / closed）");
    expect(html).toContain("当前组件测量摘要");
    expect(html).toContain("0.1552 ms");
    expect(html).toContain("[0.1000, 0.2000]");
    expect(html).toContain("IQR / MAD");
    expect(html).toContain("<svg viewBox");
    expect(html).toContain("Pareto 数据");
    expect(html).toContain("local_cuda@1");
  });

  it("adds an explicit notice when local private data was filtered from the public report", () => {
    const html = buildReportHtml({ ...basePayload(), filteredPrivateLocal: true });
    expect(html).toContain("当前为本地私有数据");
    expect(html).toContain("公开报告已过滤 private / closed");
    const publicOnly = buildReportHtml(basePayload());
    expect(publicOnly).not.toContain("当前为本地私有数据");
  });

  it("filters private/closed records, points, candidates and failures from the report", () => {
    const html = buildReportHtml(basePayload());
    expect(html).not.toContain("run-private");
    expect(html).not.toContain("private_cuda@9");
    expect(html).not.toContain("private-candidate");
    expect(html).not.toContain("private failure secret");
    expect(html).not.toContain("secret://private-candidate");
  });

  it("shows honest public empty state with not_available reasons", () => {
    const html = buildReportHtml({
      ...basePayload(),
      views: [],
      runs: [],
      candidates: [],
      builds: [],
      charts: [
        {
          ...chart,
          status: "not_available",
          reason: "no succeeded timing samples for this dtype",
          data: {},
          failure_points: [],
          source_record_hashes: [],
        },
      ],
    });
    expect(html).toContain("暂无公开记录");
    expect(html).toContain("not_available");
    expect(html).toContain("no succeeded timing samples for this dtype");
    expect(html).toContain("暂无公开运行记录");
    expect(html).not.toContain("0.1552 ms");
  });

  it("renders comparison, heatmap, stability and lineage visualizations and diagnoses", () => {
    const base = basePayload();
    const hash = "b".repeat(64);
    const charts: ChartSpec<unknown>[] = [
      {
        ...chart,
        chart_id: "c".repeat(64),
        chart_type: "comparison",
        title: "逐实现对比（fp32）",
        data: {
          dtype: "fp32",
          series: [
            {
              impl_id: hash,
              adapter_version: "local_cuda@1",
              visibility: "public",
              median_ms: 0.2,
              dispersion: { iqr: 0.02, mad: 0.01, std: 0.03 },
              confidence_interval: { lower: 0.15, upper: 0.25 },
              round_count: 5,
              sample_count: 500,
              status: "available",
              reason: null,
              source_record_hashes: [],
            },
          ],
        },
      },
      {
        ...chart,
        chart_id: "e".repeat(64),
        chart_type: "heatmap",
        title: "shape × dtype 热力",
        data: {
          shape_ids: ["mha_base"],
          dtypes: ["fp16", "bf16"],
          impl_ids: [hash],
          shape_definitions: {
            mha_base: { shape_id: "mha_base", B: 2, Hq: 8, Hkv: 8, Lq: 128, Lkv: 128, D: 64, causal: false },
          },
          cells: [
            {
              shape_id: "mha_base",
              dtype: "fp16",
              impl_id: hash,
              adapter_version: "adapter@1",
              median_ms: 0.12,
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
              impl_id: hash,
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
        },
      },
      {
        ...chart,
        chart_id: "f".repeat(64),
        chart_type: "stability",
        title: "趋势稳定性",
        data: {
          dtype: "fp32",
          visibility: { [hash]: "public" },
          stability: {
            schema_version: "stability@1",
            status: "available",
            reason: null,
            session_count: 2,
            date_count: 2,
            dates: ["2026-12-15", "2026-12-16"],
            sessions: ["2026-12-15T10:00:00Z", "2026-12-16T11:00:00Z"],
            impls: [hash],
            rank_reversal_rate: 0,
            spearman: 1,
            kendall: 1,
            dispersion: null,
            confidence_interval: null,
            session_medians: {
              [hash]: [
                { session: "2026-12-15T10:00:00Z", date: "2026-12-15", median_ms: 0.2 },
                { session: "2026-12-16T11:00:00Z", date: "2026-12-16", median_ms: 0.21 },
              ],
            },
            source_record_hashes: [],
          },
        },
      },
      {
        ...chart,
        chart_id: "1".repeat(64),
        chart_type: "lineage",
        title: "测量血缘",
        data: {
          entries: [
            {
              run_id: "lineage-run-1",
              record_hash: "2".repeat(64),
              impl_id: hash,
              adapter_version: "local_cuda@1",
              status: "succeeded",
              started_at: "2026-12-16T00:00:00Z",
              dtype: "fp32",
              shape_id: "mha_base",
              visibility: "public",
              source_commit: null,
              build_artifact_id: null,
              env_fingerprint_id: "3".repeat(64),
              code_version: "git:test",
              view_id: "4".repeat(64),
              view_source_record_hashes: [],
              error_summary: null,
            },
          ],
        },
      },
    ];
    const html = buildReportHtml({
      ...base,
      charts,
      diagnoses: [
        {
          diag_id: "5".repeat(64),
          run_id: "diag-run-1",
          tool: "nsys",
          version: "2026.6.1",
          window_filter: { kind: "post_warmup" },
          metrics: { kernel_time_share: 0.81 },
          rule_hits: [
            {
              rule_id: "kernel_time_share",
              rule_version: "1",
              status: "matched",
              evidence_refs: ["metrics.kernel_time_share"],
              message: "kernel share below threshold",
            },
          ],
          attribution: { summary: "kernel time share low" },
          replay_flags: {},
          status: "available",
          reason: null,
          impl_id: hash,
          adapter_version: "local_cuda@1",
          run_class: "timeline",
          run_status: "succeeded",
          visibility: "public",
          started_at: "2026-12-16T00:00:00Z",
          record_hash: "6".repeat(64),
          parent_run_id: "run-1",
        },
      ],
    });
    expect(html).toContain("逐实现对比数据");
    expect(html).toContain("0.2000 ms");
    expect(html).toContain("[0.1500, 0.2500]");
    expect(html).toContain("热力数据");
    expect(html).toContain("failed");
    expect(html).toContain("max_abs_diff exceeded");
    expect(html).toContain("稳定性会话中位数");
    expect(html).toContain("12-15 10:00");
    expect(html).toContain("测量血缘");
    expect(html).toContain("lineage-run-1");
    expect(html).toContain("nsys · local_cuda@1");
    expect(html).toContain("kernel_time_share@1");
    expect((html.match(/<svg/g) || []).length).toBeGreaterThanOrEqual(3);
  });
});
