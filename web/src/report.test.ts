// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { buildReportHtml } from "./report";
import type { BuildArtifact, Candidate, ChartSpec, Run } from "./types";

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
  data: {},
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
  ],
  source_record_hashes: ["a".repeat(64)],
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

describe("buildReportHtml", () => {
  it("builds a citable public report with identifiers and unreproduced claims", () => {
    const html = buildReportHtml({
      component: "attention",
      runs: [run, failedRun],
      charts: [chart],
      diagnoses: [],
      candidates: [candidate],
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
                visibility: "public",
                succeeded: 1,
                failed: 1,
                status: "covered",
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
    });
    expect(html).toContain("WarpGauge · Attention 可引用测量报告");
    expect(html).toContain("run-1");
    expect(html).toContain("a".repeat(64));
    expect(html).toContain("out of memory");
    expect(html).toContain("d".repeat(64));
    expect(html).toContain("unreproduced");
    expect(html).toContain("wg_local_test");
    expect(html).toContain("RTX 5060");
    expect(html).toContain("公开导出（已过滤 private / closed）");
  });
});
