import { formatWatermark, shortHash } from "./format";
import type {
  BuildArtifact,
  Candidate,
  ChartSpec,
  CoverageData,
  Diagnosis,
  Environment,
  Run,
} from "./types";

export type PublicReportPayload = {
  component: string;
  runs: Run[];
  charts: ChartSpec<unknown>[];
  diagnoses: Diagnosis[];
  candidates: Candidate[];
  builds: BuildArtifact[];
  coverage: CoverageData | null;
  environment: Environment | null;
  generatedAt: string;
};

function escapeHtml(value: unknown): string {
  return String(value ?? "—")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function list(values: string[] | undefined): string {
  return values && values.length ? values.join(", ") : "—";
}

function labelFor(component: string): string {
  const labels: Record<string, string> = {
    attention: "Attention",
    gemm: "GEMM",
    activation: "Activation",
    norm: "Norm",
    rope: "RoPE",
    fused_gemm: "Fused GEMM",
    sampling: "Sampling",
    sampling_v2: "Sampling v2",
    kv_cache: "KV Cache",
    quantization: "Quantization",
    moe: "MoE",
    communication: "Communication",
    multi_gpu: "Multi-GPU",
  };
  return labels[component] ?? component;
}

function scalarMetrics(metrics: Diagnosis["metrics"]): string {
  const entries = Object.entries(metrics).filter(
    ([, value]) =>
      value !== null &&
      typeof value !== "object",
  );
  if (entries.length === 0) return "—";
  return entries
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(" · ");
}

function renderCoverage(coverage: CoverageData | null): string {
  if (!coverage || coverage.components.length === 0) {
    return "<p class=\"muted\">暂无覆盖数据。</p>";
  }
  const rows = coverage.components
    .map((item) => {
      const impls = item.impls
        .map(
          (impl) =>
            `${escapeHtml(impl.adapter_version ?? shortHash(impl.impl_id))} (${escapeHtml(impl.impl_id)}, ${escapeHtml(impl.visibility)}, ${
              impl.status
            })`,
        )
        .join("<br />");
      return `<tr><td>${escapeHtml(labelFor(item.component))}</td><td>${
        item.covered ? "已覆盖" : item.failed > 0 ? "仅失败" : "未运行"
      }</td><td>${item.impl_count}</td><td>${item.succeeded}</td><td>${
        item.failed
      }</td><td>${impls || "—"}</td></tr>`;
    })
    .join("");
  return `<p class="muted">${coverage.covered_count} / ${coverage.component_count} 组件已覆盖 · ${coverage.impl_count} 实现</p>
<table><thead><tr><th>组件</th><th>状态</th><th>实现数</th><th>成功记录</th><th>失败记录</th><th>实现</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderCharts(charts: ChartSpec<unknown>[]): string {
  if (charts.length === 0) {
    return "<p class=\"muted\">当前组件暂无图表数据。</p>";
  }
  const cards = charts
    .map((chart) => {
      const failures = chart.failure_points.length
        ? `<ul>${chart.failure_points
            .map(
              (point) =>
                `<li><strong>${escapeHtml(point.adapter_version ?? shortHash(point.impl_id))}</strong> · ${escapeHtml(point.status)} · <code>${escapeHtml(point.record_hash)}</code>${
                  point.error_summary
                    ? ` · ${escapeHtml(point.error_summary.message)}`
                    : ""
                }</li>`,
            )
            .join("")}</ul>`
        : "";
      return `<article class="card">
        <h3>${escapeHtml(chart.title)} <span class="pill">${escapeHtml(chart.status)}</span></h3>
        <p class="muted">${escapeHtml(chart.question)}</p>
        ${
          chart.reason
            ? `<p class="warn">${escapeHtml(chart.status)}: ${escapeHtml(chart.reason)}</p>`
            : ""
        }
        <p class="muted">${escapeHtml(formatWatermark(chart.watermark))}</p>
        <p class="muted">chart_id: <code>${escapeHtml(chart.chart_id)}</code></p>
        <p class="muted">来源记录：${escapeHtml(
          chart.source_record_hashes.length
            ? chart.source_record_hashes.join(", ")
            : "—",
        )}</p>
        ${failures}
      </article>`;
    })
    .join("");
  return `<div class="grid">${cards}</div>`;
}

function renderRuns(runs: Run[]): string {
  if (runs.length === 0) return "<p class=\"muted\">暂无运行记录。</p>";
  const rows = runs
    .map(
      (run) => `<tr class="${run.status === "succeeded" ? "" : "failed"}">
        <td><code>${escapeHtml(run.run_id)}</code></td>
        <td><code>${escapeHtml(run.record_hash)}</code></td>
        <td>${escapeHtml(run.adapter_version)}<br /><span class="muted">${escapeHtml(shortHash(run.impl_id))}</span></td>
        <td>${escapeHtml(run.run_class)}</td>
        <td>${escapeHtml(run.status)}</td>
        <td>${escapeHtml(run.component ?? "attention")} / ${escapeHtml(run.dtype ?? "—")} / ${escapeHtml(run.shape_id ?? "—")}</td>
        <td>${escapeHtml(run.started_at)}</td>
        <td>${escapeHtml(run.error_summary?.message ?? "—")}</td>
      </tr>`,
    )
    .join("");
  return `<table><thead><tr><th>run_id</th><th>record_hash</th><th>实现</th><th>类别</th><th>状态</th><th>组件 / dtype / shape</th><th>开始时间</th><th>错误 / 原因</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderCandidates(candidates: Candidate[], builds: BuildArtifact[]): string {
  const candidateRows = candidates
    .map((card) => {
      const claims = card.claimed_metrics.length
        ? card.claimed_metrics
            .map(
              (metric) =>
                `${escapeHtml(metric.name ?? "claim")}=${escapeHtml(metric.value ?? "—")}（${escapeHtml(metric.reproduction_status)}）`,
            )
            .join("<br />")
        : "—";
      return `<tr><td><code>${escapeHtml(card.candidate_id)}</code></td><td>${escapeHtml(card.source_type)}<br /><span class="muted">${escapeHtml(card.source_url)}</span></td><td>${escapeHtml(card.fixed_commit)}</td><td>${escapeHtml(card.license)}</td><td>${escapeHtml(card.visibility)}</td><td>${escapeHtml(card.gate_status)}${card.gate_reason ? ` · ${escapeHtml(card.gate_reason)}` : ""}</td><td>${claims}</td></tr>`;
    })
    .join("");
  const buildRows = builds
    .map((build) => {
      const local = (build.extensions?.local_cuda ?? null) as Record<
        string,
        unknown
      > | null;
      const localText = local
        ? `local_cuda: ${escapeHtml(local.mode)} / ${escapeHtml(local.binding_mode ?? "—")} / ${escapeHtml(local.reproducibility ?? "—")} / module ${escapeHtml(local.module_name ?? "—")}`
        : "—";
      return `<tr><td><code>${escapeHtml(build.build_artifact_id)}</code></td><td>${escapeHtml(build.status)}</td><td>${escapeHtml(build.build_mode)}</td><td>${escapeHtml(build.artifact_hash ?? "—")}</td><td>${localText}</td><td>${escapeHtml(build.reason ?? "—")}</td></tr>`;
    })
    .join("");
  return `<h3>候选卡（作者声称值标未复现）</h3>${
    candidateRows
      ? `<table><thead><tr><th>candidate_id</th><th>来源</th><th>固定 commit</th><th>许可</th><th>可见性</th><th>闸门</th><th>声称值（未复现）</th></tr></thead><tbody>${candidateRows}</tbody></table>`
      : "<p class=\"muted\">暂无候选记录。</p>"
  }
  <h3>构建产物</h3>${
    buildRows
      ? `<table><thead><tr><th>build_artifact_id</th><th>状态</th><th>模式</th><th>artifact_hash</th><th>构建元数据</th><th>原因</th></tr></thead><tbody>${buildRows}</tbody></table>`
      : "<p class=\"muted\">暂无构建记录。</p>"
  }`;
}

function renderDiagnoses(diagnoses: Diagnosis[]): string {
  if (diagnoses.length === 0) return "<p class=\"muted\">暂无诊断记录（not_run）。</p>";
  return diagnoses
    .map((diagnosis) => {
      const hits = diagnosis.rule_hits.length
        ? `<ul>${diagnosis.rule_hits
            .map(
              (hit) =>
                `<li><strong>${escapeHtml(hit.rule_id)}@${escapeHtml(hit.rule_version)}</strong> · ${escapeHtml(hit.status)} · ${escapeHtml(hit.message)}<br /><span class="muted">证据：${escapeHtml(hit.evidence_refs.join(", ") || "—")}</span></li>`,
            )
            .join("")}</ul>`
        : "<p class=\"muted\">无规则命中。</p>";
      return `<article class="card"><h3>${escapeHtml(diagnosis.tool)} · ${escapeHtml(diagnosis.adapter_version)}</h3>
        <p class="muted">diag_id <code>${escapeHtml(diagnosis.diag_id)}</code> · run_id <code>${escapeHtml(diagnosis.run_id)}</code> · ${escapeHtml(diagnosis.run_class)} / ${escapeHtml(diagnosis.status)}</p>
        <p>${escapeHtml(diagnosis.attribution.summary)}</p>
        <p class="muted">指标：${escapeHtml(scalarMetrics(diagnosis.metrics))}</p>
        ${hits}
      </article>`;
    })
    .join("");
}

export function buildReportHtml(payload: PublicReportPayload): string {
  const watermark = payload.charts[0]?.watermark;
  const env = payload.environment;
  const envLine = env
    ? [env.gpu, env.driver, env.pytorch, env.triton, env.sm]
        .filter(Boolean)
        .join(" · ")
    : "环境未记录";
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>WarpGauge 测量报告 · ${escapeHtml(labelFor(payload.component))}</title>
<style>
  body { font-family: "Inter", "Noto Sans SC", system-ui, sans-serif; color: #17202b; background: #f4f7fb; margin: 0; padding: 32px; line-height: 1.55; }
  main { max-width: 1100px; margin: 0 auto; }
  h1 { margin: 0 0 8px; font-size: 24px; }
  h2 { margin-top: 28px; font-size: 18px; border-bottom: 1px solid #d6e0ea; padding-bottom: 6px; }
  h3 { margin: 0 0 6px; font-size: 15px; }
  p { margin: 6px 0; }
  .muted { color: #5c7086; font-size: 13px; }
  .warn { color: #c02b2b; background: #fde8e8; padding: 6px 8px; border-radius: 6px; }
  .pill { display: inline-block; border: 1px solid #d6e0ea; border-radius: 999px; padding: 1px 8px; font-size: 11px; color: #5c7086; vertical-align: middle; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 12px; }
  .card { background: #fff; border: 1px solid #d6e0ea; border-radius: 10px; padding: 12px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin: 8px 0 16px; }
  th, td { text-align: left; padding: 7px 6px; border-bottom: 1px solid #d6e0ea; vertical-align: top; }
  th { color: #5c7086; font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; }
  code { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11px; word-break: break-all; }
  ul { padding-left: 18px; font-size: 13px; }
  .failed td { background: #fde8e8; }
  .footer { margin-top: 28px; padding-top: 12px; border-top: 1px solid #d6e0ea; color: #5c7086; font-size: 12px; }
</style>
</head>
<body>
<main>
  <h1>WarpGauge · ${escapeHtml(labelFor(payload.component))} 可引用测量报告</h1>
  <p class="muted">A Trustworthy LLM Kernel Lab · 公开导出（已过滤 private / closed） · 生成时间 ${escapeHtml(payload.generatedAt)}</p>
  <p class="muted">环境：${escapeHtml(envLine)}${watermark ? ` · ${escapeHtml(formatWatermark(watermark))}` : ""}</p>
  <p class="muted">本报告为过程快照，非性能真值；指标以 RunRecord / BuildArtifact / DiagnosticReport 为准。单会话冒烟不构成稳定性结论。</p>

  <h2>摘要</h2>
  <p>运行记录 ${payload.runs.length} 条（失败 ${payload.runs.filter((run) => run.status !== "succeeded").length} 条保留）；图表 ${payload.charts.length} 张；候选 ${payload.candidates.length} 张；构建 ${payload.builds.length} 条；诊断 ${payload.diagnoses.length} 条。</p>
  <p class="muted">公开导出来自 API 的公开视图（include_private=false）；私有源码 / 二进制不进本报告。单图矢量 SVG 请在各图表卡片导出。</p>

  <h2>组件覆盖地图</h2>
  ${renderCoverage(payload.coverage)}

  <h2>当前组件图表（${escapeHtml(labelFor(payload.component))}）</h2>
  ${renderCharts(payload.charts)}

  <h2>诊断与规则命中</h2>
  ${renderDiagnoses(payload.diagnoses)}

  <h2>候选、闸门与构建</h2>
  ${renderCandidates(payload.candidates, payload.builds)}

  <h2>运行记录</h2>
  ${renderRuns(payload.runs)}

  <p class="footer">WarpGauge · 报告由只读 API 数据生成；所有 run_id / record_hash / chart_id 均可回溯到 append-only 记录与内容寻址产物。</p>
</main>
</body>
</html>`;
}

export function downloadHtml(html: string, filename: string): void {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
