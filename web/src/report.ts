import { componentLabel } from "./constants";
import { formatCi, formatMs, formatWatermark, shortHash } from "./format";
import type {
  BuildArtifact,
  Candidate,
  ChartSpec,
  ComparisonData,
  CoverageData,
  Diagnosis,
  Environment,
  HeatmapData,
  LineageData,
  ParetoData,
  Run,
  StabilityData,
  ViewMetric,
} from "./types";

export type PublicReportPayload = {
  component: string;
  views: ViewMetric[];
  runs: Run[];
  charts: ChartSpec<unknown>[];
  diagnoses: Diagnosis[];
  candidates: Candidate[];
  builds: BuildArtifact[];
  coverage: CoverageData | null;
  environment: Environment | null;
  generatedAt: string;
  filteredPrivateLocal?: boolean;
};

function escapeHtml(value: unknown): string {
  return String(value ?? "—")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isPublic(value: unknown): boolean {
  return value !== "private" && value !== "closed";
}

function scalarMetrics(metrics: Diagnosis["metrics"]): string {
  const entries = Object.entries(metrics).filter(
    ([, value]) => value !== null && typeof value !== "object",
  );
  if (entries.length === 0) return "—";
  return entries
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(" · ");
}

function renderCoverage(coverage: CoverageData | null): string {
  if (!coverage || coverage.components.length === 0) {
    return '<p class="muted">暂无覆盖数据。</p>';
  }
  const rows = coverage.components
    .map((item) => {
      const impls = item.impls
        .filter((impl) => isPublic(impl.visibility))
        .map(
          (impl) =>
            `${escapeHtml(impl.adapter_version ?? shortHash(impl.impl_id))} (${escapeHtml(impl.impl_id)}, ${escapeHtml(impl.visibility)}, ${escapeHtml(impl.status)})`,
        )
        .join("<br />");
      return `<tr><td>${escapeHtml(componentLabel(item.component))}</td><td>${
        item.covered ? "已覆盖" : item.failed > 0 ? "仅失败" : "未运行"
      }</td><td>${item.impl_count}</td><td>${item.succeeded}</td><td>${
        item.failed
      }</td><td>${impls || "—"}</td></tr>`;
    })
    .join("");
  return `<p class="muted">${coverage.covered_count} / ${coverage.component_count} 组件已覆盖 · ${coverage.impl_count} 实现</p>
<table><caption>组件覆盖地图</caption><thead><tr><th>组件</th><th>状态</th><th>实现数</th><th>成功记录</th><th>失败记录</th><th>实现</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function chartStatusNote(chart: ChartSpec<unknown>): string {
  if (chart.status === "available") return "";
  return `<p class="warn">${escapeHtml(chart.status)}${chart.reason ? `: ${escapeHtml(chart.reason)}` : ""}</p>`;
}

function renderParetoSvg(chart: ChartSpec<unknown>): string {
  const data = chart.data as Partial<ParetoData>;
  const points = (data.points ?? []).filter(
    (point) => point.median_ms !== null && isPublic(point.visibility),
  );
  const width = 680;
  const height = 220;
  const left = 64;
  const right = 24;
  const top = 24;
  const bottom = 40;
  const max = Math.max(1e-9, ...points.map((point) => point.median_ms ?? 0)) * 1.15;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const x = (value: number) => left + (value / max) * plotWidth;
  const y = (value: number) => top + (1 - value / max) * plotHeight;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => max * ratio);
  const pointMarkup = points
    .map((point) => {
      const cx = x(point.median_ms ?? 0);
      const cy = y(point.correctness === "passed" ? max : 0);
      const label = point.adapter_version ?? shortHash(point.impl_id);
      const anchor = cx > width - 110 ? "end" : "start";
      const tx = cx > width - 110 ? cx - 10 : cx + 10;
      return `<g><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="${
        point.correctness === "passed" ? "#157a4a" : "#c22b35"
      }"/><text x="${tx.toFixed(1)}" y="${(cy - 10).toFixed(1)}" text-anchor="${anchor}" class="chart-label">${escapeHtml(label)}</text></g>`;
    })
    .join("");
  const tickMarkup = ticks
    .map(
      (tick) =>
        `<line x1="${x(tick).toFixed(1)}" y1="${top + plotHeight}" x2="${x(tick).toFixed(1)}" y2="${top + plotHeight + 4}" stroke="#d6e0ea"/><text x="${x(tick).toFixed(1)}" y="${height - 10}" text-anchor="middle" class="chart-tick">${tick.toFixed(2)}</text>`,
    )
    .join("");
  const rows = points
    .map(
      (point) => `<tr><td>${escapeHtml(point.adapter_version ?? shortHash(point.impl_id))}</td><td>${escapeHtml(point.correctness)}</td><td>${escapeHtml(formatMs(point.median_ms))}</td><td>${escapeHtml(`${(point.failure_rate.rate * 100).toFixed(1)}%`)}</td><td><code>${escapeHtml(point.impl_id)}</code></td></tr>`,
    )
    .join("");
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(chart.title)}" class="report-chart-svg">
    <line x1="${left}" y1="${top}" x2="${left}" y2="${top + plotHeight}" stroke="#d6e0ea"/>
    <line x1="${left}" y1="${top + plotHeight}" x2="${width - right}" y2="${top + plotHeight}" stroke="#d6e0ea"/>
    ${tickMarkup}
    <text x="${width / 2}" y="${height - 1}" text-anchor="middle" class="chart-tick">中位延迟 / ms（轴从 0 开始）</text>
    ${pointMarkup || `<text x="${width / 2}" y="${top + plotHeight / 2}" text-anchor="middle" class="chart-tick">无可比延迟点</text>`}
  </svg>${
    rows
      ? `<table><caption>Pareto 数据</caption><thead><tr><th>实现</th><th>正确性</th><th>中位延迟</th><th>失败率</th><th>impl_id</th></tr></thead><tbody>${rows}</tbody></table>`
      : ""
  }`;
}

function renderComparisonSvg(chart: ChartSpec<unknown>): string {
  const data = chart.data as Partial<ComparisonData>;
  const series = (data.series ?? []).filter(
    (item) => item.median_ms !== null && isPublic(item.visibility),
  );
  const width = 680;
  const rowHeight = 42;
  const height = Math.max(150, series.length * rowHeight + 56);
  const left = 150;
  const right = 128;
  const max =
    Math.max(
      1e-9,
      ...series.flatMap((item) => [
        item.median_ms ?? 0,
        item.confidence_interval?.upper ?? 0,
      ]),
    ) * 1.15;
  const plotWidth = width - left - right;
  const x = (value: number) => left + (value / max) * plotWidth;
  const rows = series
    .map((item, index) => {
      const top = 18 + index * rowHeight;
      const label = item.adapter_version ?? shortHash(item.impl_id);
      const median = item.median_ms ?? 0;
      const ci = item.confidence_interval;
      const ciMarkup = ci
        ? `<line x1="${x(ci.lower).toFixed(1)}" y1="${top + 10}" x2="${x(ci.upper).toFixed(1)}" y2="${top + 10}" stroke="#142033"/><line x1="${x(ci.lower).toFixed(1)}" y1="${top + 5}" x2="${x(ci.lower).toFixed(1)}" y2="${top + 15}" stroke="#142033"/><line x1="${x(ci.upper).toFixed(1)}" y1="${top + 5}" x2="${x(ci.upper).toFixed(1)}" y2="${top + 15}" stroke="#142033"/>`
        : "";
      return `<g><text x="8" y="${top + 14}" class="chart-label">${escapeHtml(label)}</text><rect x="${left}" y="${top}" width="${Math.max(1, x(median) - left).toFixed(1)}" height="18" fill="#2563eb"/><text x="${(x(median) + 5).toFixed(1)}" y="${top + 13}" class="chart-label">${escapeHtml(formatMs(item.median_ms))}</text>${ciMarkup}<text x="${width - 6}" y="${top + 13}" text-anchor="end" class="chart-tick">${escapeHtml(formatCi(ci))}</text></g>`;
    })
    .join("");
  const tableRows = series
    .map(
      (item) => `<tr><td>${escapeHtml(item.adapter_version ?? shortHash(item.impl_id))}</td><td>${escapeHtml(formatMs(item.median_ms))}</td><td>${escapeHtml(formatCi(item.confidence_interval))}</td><td>${escapeHtml(item.status)}${item.reason ? ` · ${escapeHtml(item.reason)}` : ""}</td><td>${escapeHtml(`${item.sample_count} / ${item.round_count}`)}</td><td><code>${escapeHtml(item.impl_id)}</code></td></tr>`,
    )
    .join("");
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(chart.title)}" class="report-chart-svg">
    <line x1="${left}" y1="14" x2="${left}" y2="${height - 28}" stroke="#d6e0ea"/>
    ${rows || `<text x="${width / 2}" y="${height / 2}" text-anchor="middle" class="chart-tick">无可比实现</text>`}
  </svg>${
    tableRows
      ? `<table><caption>逐实现对比数据</caption><thead><tr><th>实现</th><th>中位延迟</th><th>95% CI</th><th>状态</th><th>样本 / 轮数</th><th>impl_id</th></tr></thead><tbody>${tableRows}</tbody></table>`
      : ""
  }`;
}

function heatStyle(status: string, median: number | null, ratio: number): { fill: string; text: string } {
  if (status === "failed") {
    return { fill: "#fde8e8", text: "#8f1d24" };
  }
  if (median === null) {
    return { fill: "#e8eef7", text: "#3d5168" };
  }
  if (ratio < 0.25) return { fill: "#eff6ff", text: "#0b1524" };
  if (ratio < 0.5) return { fill: "#dbeafe", text: "#0b1524" };
  if (ratio < 0.75) return { fill: "#93c5fd", text: "#0b1524" };
  if (ratio < 0.9) return { fill: "#2563eb", text: "#ffffff" };
  return { fill: "#1e3a8a", text: "#ffffff" };
}

function renderHeatmapSvg(chart: ChartSpec<unknown>): string {
  const data = chart.data as Partial<HeatmapData>;
  const shapeIds = data.shape_ids ?? [];
  const dtypes = data.dtypes ?? [];
  const cells = (data.cells ?? []).filter((cell) => isPublic(cell.visibility));
  if (cells.length === 0) {
    return '<p class="muted">暂无公开热力数据。</p>';
  }
  const implIds = Array.from(new Set(cells.map((cell) => cell.impl_id))).sort();
  const cellWidth = 120;
  const cellHeight = 48;
  const left = 140;
  const top = 36;
  const width = Math.max(420, left + Math.max(1, dtypes.length) * cellWidth + 12);
  const height = Math.max(140, top + Math.max(1, shapeIds.length) * cellHeight + 12);
  const headers = dtypes
    .map(
      (dtype, column) =>
        `<text x="${left + column * cellWidth + cellWidth / 2}" y="22" text-anchor="middle" class="chart-label">${escapeHtml(dtype)}</text>`,
    )
    .join("");
  const rowLabels = shapeIds
    .map(
      (shapeId, row) =>
        `<text x="${left - 8}" y="${top + row * cellHeight + cellHeight / 2 + 4}" text-anchor="end" class="chart-label">${escapeHtml(shapeId)}</text>`,
    )
    .join("");
  const svgs = implIds
    .map((implId) => {
      const implCells = cells.filter((cell) => cell.impl_id === implId);
      const adapter =
        implCells.find((cell) => cell.adapter_version)?.adapter_version ?? shortHash(implId);
      const max = Math.max(1e-9, ...implCells.map((cell) => cell.median_ms ?? 0));
      const cellMarkup = implCells
        .map((cell) => {
          const column = dtypes.indexOf(cell.dtype);
          const row = shapeIds.indexOf(cell.shape_id);
          if (column < 0 || row < 0) return "";
          const ratio = cell.median_ms === null ? 0 : Math.min(1, cell.median_ms / max);
          const style = heatStyle(cell.status, cell.median_ms, ratio);
          const x = left + column * cellWidth;
          const y = top + row * cellHeight;
          const main = cell.status === "failed" ? "failed" : formatMs(cell.median_ms);
          const second =
            cell.status === "failed"
              ? (cell.reason ?? "reason 未记录")
              : `${cell.sample_count} samples`;
          return `<g><rect x="${x}" y="${y}" width="${cellWidth - 6}" height="${cellHeight - 6}" rx="4" fill="${style.fill}" stroke="#d6e0ea"/><text x="${x + (cellWidth - 6) / 2}" y="${y + 18}" text-anchor="middle" class="chart-label" fill="${style.text}">${escapeHtml(main)}</text><text x="${x + (cellWidth - 6) / 2}" y="${y + 33}" text-anchor="middle" class="chart-tick" fill="${style.text}">${escapeHtml(second)}</text></g>`;
        })
        .join("");
      return `<h4>${escapeHtml(adapter)} · <code>${escapeHtml(shortHash(implId))}</code></h4>
<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(chart.title)} · ${escapeHtml(adapter)}" class="report-chart-svg">
    ${headers}${rowLabels}${cellMarkup || `<text x="${width / 2}" y="${height / 2}" text-anchor="middle" class="chart-tick">无 shape/dtype 记录</text>`}
  </svg>`;
    })
    .join("");
  const rows = cells
    .map(
      (cell) => `<tr><td>${escapeHtml(cell.adapter_version ?? shortHash(cell.impl_id))}</td><td><code>${escapeHtml(shortHash(cell.impl_id))}</code></td><td>${escapeHtml(cell.shape_id)}</td><td>${escapeHtml(cell.dtype)}</td><td>${escapeHtml(cell.status)}${cell.reason ? ` · ${escapeHtml(cell.reason)}` : ""}</td><td>${escapeHtml(formatMs(cell.median_ms))}</td><td>${cell.sample_count}</td></tr>`,
    )
    .join("");
  return `${svgs}<table><caption>热力数据（按实现拆分，不混算）</caption><thead><tr><th>实现</th><th>impl_id</th><th>shape</th><th>dtype</th><th>状态 / 原因</th><th>中位延迟</th><th>样本数</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderStabilitySvg(chart: ChartSpec<unknown>): string {
  const data = chart.data as Partial<StabilityData>;
  const stability = data.stability;
  if (!stability) {
    return '<p class="muted">暂无稳定性数据。</p>';
  }
  const sessions = stability.sessions ?? [];
  const impls = stability.impls ?? [];
  const values = Object.values(stability.session_medians ?? {}).flatMap((items) =>
    items.map((item) => item.median_ms),
  );
  const max = Math.max(1e-9, ...values) * 1.15;
  const width = 680;
  const height = 220;
  const left = 56;
  const right = 24;
  const top = 24;
  const bottom = 48;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const x = (index: number) =>
    left +
    (sessions.length <= 1 ? plotWidth / 2 : (index / (sessions.length - 1)) * plotWidth);
  const y = (value: number) => top + (1 - value / max) * plotHeight;
  const colors = ["#2457e6", "#c66a0a", "#7338c9", "#0e756d", "#b32663"];
  const seriesMarkup = impls
    .filter((implId) => isPublic(data.visibility?.[implId] ?? "public"))
    .map((implId, seriesIndex) => {
      const points = (stability.session_medians?.[implId] ?? []).map((point) => ({
        cx: x(sessions.indexOf(point.session)),
        cy: y(point.median_ms),
        session: point.session,
        median_ms: point.median_ms,
      }));
      const polyline =
        points.length > 1
          ? `<polyline points="${points.map((point) => `${point.cx.toFixed(1)},${point.cy.toFixed(1)}`).join(" ")}" fill="none" stroke="${colors[seriesIndex % 5]}" stroke-width="2"/>`
          : "";
      const circles = points
        .map(
          (point) =>
            `<circle cx="${point.cx.toFixed(1)}" cy="${point.cy.toFixed(1)}" r="4.5" fill="${colors[seriesIndex % 5]}"/>`,
        )
        .join("");
      return `<g>${polyline}${circles}</g>`;
    })
    .join("");
  const sessionLabels = sessions
    .map(
      (session, index) =>
        `<text x="${x(index).toFixed(1)}" y="${height - 22}" text-anchor="middle" class="chart-tick">${escapeHtml(session.slice(5, 16).replace("T", " "))}</text>`,
    )
    .join("");
  const rows = impls
    .filter((implId) => isPublic(data.visibility?.[implId] ?? "public"))
    .map((implId) => {
      const points = stability.session_medians?.[implId] ?? [];
      const details = points
        .map((point) => `${point.session}: ${formatMs(point.median_ms)}`)
        .join("<br />");
      return `<tr><td>${escapeHtml(implId)}</td><td>${details || "—"}</td></tr>`;
    })
    .join("");
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(chart.title)}" class="report-chart-svg">
    <line x1="${left}" y1="${top}" x2="${left}" y2="${top + plotHeight}" stroke="#d6e0ea"/>
    <line x1="${left}" y1="${top + plotHeight}" x2="${width - right}" y2="${top + plotHeight}" stroke="#d6e0ea"/>
    ${sessionLabels}${seriesMarkup}
    <text x="${left - 8}" y="${top + 4}" text-anchor="end" class="chart-tick">${max.toFixed(2)} ms</text>
  </svg>
  <p class="muted">稳定性：${escapeHtml(stability.status)}${stability.reason ? ` · ${escapeHtml(stability.reason)}` : ""} · 会话 ${stability.session_count} / 日期 ${stability.date_count} · 排序反转率 ${escapeHtml(String(stability.rank_reversal_rate ?? "—"))}${
    stability.status === "available" && stability.rank_reversal_rate === null
      ? " · 覆盖达标但无跨会话重复实现，排序指标不可计算（null）"
      : ""
  }</p>${
    rows
      ? `<table><caption>稳定性会话中位数</caption><thead><tr><th>实现</th><th>会话中位数</th></tr></thead><tbody>${rows}</tbody></table>`
      : ""
  }`;
}

function renderLineageTable(chart: ChartSpec<unknown>): string {
  const data = chart.data as Partial<LineageData>;
  const entries = (data.entries ?? []).filter((entry) => isPublic(entry.visibility));
  if (entries.length === 0) {
    return '<p class="muted">暂无测量血缘。</p>';
  }
  const rows = entries
    .map(
      (entry) =>
        `<tr><td>${escapeHtml(entry.adapter_version ?? shortHash(entry.impl_id))}</td><td><code>${escapeHtml(entry.run_id)}</code></td><td><code>${escapeHtml(entry.record_hash)}</code></td><td>${escapeHtml(entry.status)}${entry.error_summary ? ` · ${escapeHtml(entry.error_summary.message)}` : ""}</td></tr>`,
    )
    .join("");
  return `<table><caption>测量血缘</caption><thead><tr><th>实现</th><th>run_id</th><th>record_hash</th><th>状态 / 错误</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderChartVisual(chart: ChartSpec<unknown>): string {
  if (chart.chart_type === "pareto") return renderParetoSvg(chart);
  if (chart.chart_type === "comparison") return renderComparisonSvg(chart);
  if (chart.chart_type === "heatmap") return renderHeatmapSvg(chart);
  if (chart.chart_type === "stability") return renderStabilitySvg(chart);
  if (chart.chart_type === "lineage") return renderLineageTable(chart);
  return "";
}

function renderCharts(charts: ChartSpec<unknown>[]): string {
  if (charts.length === 0) {
    return '<p class="muted">当前组件暂无图表数据（not_available）。</p>';
  }
  const cards = charts
    .map((chart) => {
      const failures = chart.failure_points
        .filter((point) => isPublic(point.visibility))
        .map(
          (point) =>
            `<li><strong>${escapeHtml(point.adapter_version ?? shortHash(point.impl_id))}</strong> · ${escapeHtml(point.status)} · <code>${escapeHtml(point.record_hash)}</code>${
              point.error_summary
                ? ` · ${escapeHtml(point.error_summary.message)}`
                : ""
            }</li>`,
        );
      const failureList = failures.length
        ? `<ul>${failures.join("")}</ul>`
        : "";
      return `<article class="card">
        <h3>${escapeHtml(chart.title)} <span class="pill">${escapeHtml(chart.status)}</span></h3>
        <p class="muted">${escapeHtml(chart.question)}</p>
        ${chartStatusNote(chart)}
        ${chart.status === "available" ? renderChartVisual(chart) : ""}
        <p class="muted">${escapeHtml(formatWatermark(chart.watermark))}</p>
        <p class="muted">chart_id: <code>${escapeHtml(chart.chart_id)}</code></p>
        <p class="muted">来源记录：${escapeHtml(
          chart.source_record_hashes.length
            ? chart.source_record_hashes.join(", ")
            : "—",
        )}</p>
        ${failureList}
      </article>`;
    })
    .join("");
  return `<div class="grid">${cards}</div>`;
}

function renderViews(component: string, views: ViewMetric[]): string {
  const componentViews = views.filter(
    (view) => (view.extensions.component ?? "attention") === component,
  );
  if (componentViews.length === 0) {
    return '<p class="muted">暂无公开记录：公开视图下当前组件没有 measurement（private / closed 已过滤，not_available）。</p>';
  }
  const rows = componentViews
    .map((view) => {
      const dispersion = view.dispersion
        ? `${view.dispersion.iqr.toFixed(4)} / ${view.dispersion.mad.toFixed(4)}`
        : "—";
      return `<tr class="${view.status === "available" ? "" : "failed"}">
        <td>${escapeHtml(view.extensions.impl_id ? shortHash(view.extensions.impl_id) : "—")}</td>
        <td>${escapeHtml(view.status)}${view.reason ? ` · ${escapeHtml(view.reason)}` : ""}</td>
        <td>${escapeHtml(formatMs(view.value))}</td>
        <td>${escapeHtml(dispersion)}</td>
        <td>${escapeHtml(formatCi(view.confidence_interval))}</td>
        <td>${view.round_count} / ${view.sample_count}</td>
        <td>${escapeHtml(view.source_record_hashes.map(shortHash).join(", ") || "—")}</td>
      </tr>`;
    })
    .join("");
  return `<table><caption>当前组件公开测量摘要（来自 /views）</caption><thead><tr><th>实现</th><th>状态 / 原因</th><th>中位延迟</th><th>IQR / MAD</th><th>95% CI</th><th>轮数 / 样本</th><th>来源记录</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderRuns(runs: Run[]): string {
  if (runs.length === 0) {
    return '<p class="muted">暂无公开运行记录（private / closed 已过滤）。</p>';
  }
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
  return `<table><caption>公开运行记录</caption><thead><tr><th>run_id</th><th>record_hash</th><th>实现</th><th>类别</th><th>状态</th><th>组件 / dtype / shape</th><th>开始时间</th><th>错误 / 原因</th></tr></thead><tbody>${rows}</tbody></table>`;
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
      ? `<table><caption>候选卡</caption><thead><tr><th>candidate_id</th><th>来源</th><th>固定 commit</th><th>许可</th><th>可见性</th><th>闸门</th><th>声称值（未复现）</th></tr></thead><tbody>${candidateRows}</tbody></table>`
      : '<p class="muted">暂无候选记录（private / closed 已过滤）。</p>'
  }
  <h3>构建产物</h3>${
    buildRows
      ? `<table><caption>构建产物</caption><thead><tr><th>build_artifact_id</th><th>状态</th><th>模式</th><th>artifact_hash</th><th>构建元数据</th><th>原因</th></tr></thead><tbody>${buildRows}</tbody></table>`
      : '<p class="muted">暂无构建记录（private / closed 已过滤）。</p>'
  }`;
}

function renderDiagnoses(diagnoses: Diagnosis[]): string {
  if (diagnoses.length === 0) {
    return '<p class="muted">暂无公开诊断记录（not_run）。</p>';
  }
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
  const publicRuns = payload.runs.filter((run) => isPublic(run.visibility));
  const publicViews = payload.views;
  const publicCharts = payload.charts.map((chart) => ({
    ...chart,
    failure_points: chart.failure_points.filter((point) => isPublic(point.visibility)),
  }));
  const publicDiagnoses = payload.diagnoses.filter((diagnosis) =>
    isPublic(diagnosis.visibility),
  );
  const publicCandidates = payload.candidates.filter((candidate) =>
    isPublic(candidate.visibility),
  );
  const publicBuilds = payload.builds.filter((build) => isPublic(build.visibility));
  const watermark = publicCharts[0]?.watermark;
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
<title>WarpGauge 测量报告 · ${escapeHtml(componentLabel(payload.component))}</title>
<style>
  body { font-family: "Inter", "Noto Sans SC", system-ui, sans-serif; color: #17202b; background: #f4f7fb; margin: 0; padding: 32px; line-height: 1.55; }
  main { max-width: 1100px; margin: 0 auto; }
  h1 { margin: 0 0 8px; font-size: 24px; }
  h2 { margin-top: 28px; font-size: 18px; border-bottom: 1px solid #d6e0ea; padding-bottom: 6px; }
  h3 { margin: 0 0 6px; font-size: 15px; }
  p { margin: 6px 0; }
  .muted { color: #5c7086; font-size: 13px; }
  .warn { color: #a12a2a; background: #fde8e8; padding: 6px 8px; border-radius: 6px; }
  .pill { display: inline-block; border: 1px solid #d6e0ea; border-radius: 999px; padding: 1px 8px; font-size: 11px; color: #5c7086; vertical-align: middle; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 12px; }
  .card { background: #fff; border: 1px solid #d6e0ea; border-radius: 10px; padding: 12px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin: 8px 0 16px; }
  caption { text-align: left; color: #5c7086; font-size: 12px; padding: 4px 0; }
  th, td { text-align: left; padding: 7px 6px; border-bottom: 1px solid #d6e0ea; vertical-align: top; }
  th { color: #5c7086; font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; }
  code { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11px; word-break: break-all; }
  ul { padding-left: 18px; font-size: 13px; }
  .failed td { background: #fde8e8; }
  .report-chart-svg { width: 100%; height: auto; background: #fff; border: 1px solid #e3ebf4; border-radius: 8px; margin: 8px 0; }
  .chart-label { fill: #17202b; font-size: 12px; }
  .chart-tick { fill: #5c7086; font-size: 11px; }
  .footer { margin-top: 28px; padding-top: 12px; border-top: 1px solid #d6e0ea; color: #5c7086; font-size: 12px; }
</style>
</head>
<body>
<main>
  <h1>WarpGauge · ${escapeHtml(componentLabel(payload.component))} 可引用测量报告</h1>
  <p class="muted">A Trustworthy LLM Kernel Lab · 公开导出（已过滤 private / closed） · 生成时间 ${escapeHtml(payload.generatedAt)}</p>
  <p class="muted">环境：${escapeHtml(envLine)}${watermark ? ` · ${escapeHtml(formatWatermark(watermark))}` : ""}</p>
  <p class="muted">本报告为过程快照，非性能真值；指标以 RunRecord / BuildArtifact / DiagnosticReport 为准。单会话冒烟不构成稳定性结论。</p>

  <h2>摘要</h2>
  <p>公开运行记录 ${publicRuns.length} 条（失败 ${publicRuns.filter((run) => run.status !== "succeeded").length} 条保留）；公开 view ${publicViews.length} 条；图表 ${publicCharts.length} 张；候选 ${publicCandidates.length} 张；构建 ${publicBuilds.length} 条；诊断 ${publicDiagnoses.length} 条。</p>
  <p class="muted">公开导出来自 API 的公开视图（include_private=false）；private / closed 的源码 / 二进制 / 记录不进本报告。单图矢量 SVG 请在各图表卡片导出。</p>
  ${
    payload.filteredPrivateLocal
      ? '<p class="warn" data-testid="report-private-notice">当前为本地私有数据：公开报告已过滤 private / closed 记录，仅展示公开可见内容；如需查看私有数据请使用本地页面或显式 include_private=true 的只读 API。公开导出永不包含 private / closed。</p>'
      : ""
  }

  <h2>当前组件测量摘要（${escapeHtml(componentLabel(payload.component))}）</h2>
  ${renderViews(payload.component, publicViews)}

  <h2>组件覆盖地图</h2>
  ${renderCoverage(payload.coverage)}

  <h2>当前组件图表（${escapeHtml(componentLabel(payload.component))}）</h2>
  ${renderCharts(publicCharts)}

  <h2>诊断与规则命中</h2>
  ${renderDiagnoses(publicDiagnoses)}

  <h2>候选、闸门与构建</h2>
  ${renderCandidates(publicCandidates, publicBuilds)}

  <h2>运行记录</h2>
  ${renderRuns(publicRuns)}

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
