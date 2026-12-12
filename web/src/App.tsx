import { useEffect, useMemo, useState } from "react";

import { ChartRenderer } from "./charts";
import { formatCi, formatMs, formatWatermark, shortHash } from "./format";
import type {
  ChartSpec,
  Diagnosis,
  Environment,
  Run,
  ViewMetric,
} from "./types";

const query = "?include_private=true";

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${path}${query}`);
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

function formatWindow(filter: Record<string, unknown>): string {
  const parts = Object.entries(filter).map(
    ([key, value]) => `${key}=${String(value)}`,
  );
  return parts.length > 0 ? parts.join(" · ") : "—";
}

export default function App() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [views, setViews] = useState<ViewMetric[]>([]);
  const [charts, setCharts] = useState<ChartSpec<unknown>[]>([]);
  const [diagnoses, setDiagnoses] = useState<Diagnosis[]>([]);
  const [environment, setEnvironment] = useState<Environment | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      getJson<{ runs: Run[] }>("/runs"),
      getJson<{ views: ViewMetric[] }>("/views"),
      getJson<{ charts: ChartSpec<unknown>[] }>("/charts"),
      getJson<{ diagnoses: Diagnosis[] }>("/diagnosis").catch(() => ({
        diagnoses: [],
      })),
      getJson<Environment>("/environment").catch(() => null),
    ])
      .then(([runPayload, viewPayload, chartPayload, diagnosisPayload, env]) => {
        setRuns(runPayload.runs);
        setViews(viewPayload.views);
        setCharts(chartPayload.charts);
        setDiagnoses(diagnosisPayload.diagnoses);
        setEnvironment(env);
      })
      .catch((reason: Error) => setError(reason.message));
  }, []);

  const timingRuns = useMemo(
    () => runs.filter((run) => run.run_class === "timing"),
    [runs],
  );

  const diagnosticRuns = useMemo(
    () => runs.filter((run) => run.run_class !== "timing"),
    [runs],
  );

  const visibleDiagnosticRuns = useMemo(() => {
    if (!selectedRunId) {
      return diagnosticRuns;
    }
    return diagnosticRuns.filter(
      (run) =>
        run.run_id === selectedRunId || run.parent_run_id === selectedRunId,
    );
  }, [diagnosticRuns, selectedRunId]);

  const viewByImpl = useMemo(() => {
    const mapping = new Map<string, ViewMetric>();
    for (const view of views) {
      mapping.set(view.extensions.impl_id, view);
    }
    return mapping;
  }, [views]);

  const visibleDiagnoses = useMemo(() => {
    if (!selectedRunId) {
      return diagnoses;
    }
    return diagnoses.filter(
      (diagnosis) =>
        diagnosis.run_id === selectedRunId ||
        diagnosis.parent_run_id === selectedRunId,
    );
  }, [diagnoses, selectedRunId]);

  const hasData =
    runs.length > 0 ||
    charts.some((chart) => chart.source_record_hashes.length > 0);
  const watermark = charts[0]?.watermark;

  return (
    <main>
      <header>
        <h1>WarpGauge · Attention 可视化</h1>
        <p className="watermark" data-testid="app-watermark">
          {watermark
            ? formatWatermark(watermark)
            : environment?.gpu
              ? `${environment.gpu} · 本地私有模式`
              : "环境未记录 · 本地私有模式"}
        </p>
        <p className="note">
          所有图表读取同一条 append-only RunRecord；失败点保留可见，不使用演示数据。
        </p>
      </header>

      {error ? <p className="error">读取失败：{error}</p> : null}

      {!hasData && !error ? (
        <p className="empty" data-testid="app-empty">
          暂无运行记录：先执行 warp-gauge run。
        </p>
      ) : null}

      {hasData ? (
        <section className="charts" aria-label="图表">
          {charts.map((chart) => (
            <ChartRenderer
              key={chart.chart_id}
              chart={chart}
              onSelectRun={setSelectedRunId}
            />
          ))}
        </section>
      ) : null}

      {hasData ? (
        <section className="diagnosis" data-testid="diagnosis-panel">
          <h2>诊断归因</h2>
          <p className="note">
            timeline / profiling 诊断运行与 timing 运行分列；剖析数字只在本区展示，不进入验收对比图。
          </p>
          {selectedRunId ? (
            <p className="note" data-testid="diagnosis-filter">
              筛选 run {shortHash(selectedRunId)}
              <button
                type="button"
                className="link-button"
                data-testid="diagnosis-clear"
                onClick={() => setSelectedRunId(null)}
              >
                清除筛选
              </button>
            </p>
          ) : null}
          {visibleDiagnoses.length === 0 ? (
            <p className="empty" data-testid="diagnosis-not-run">
              诊断归因：not_run；先执行 warp-gauge diagnose 记录诊断运行。
            </p>
          ) : (
            <div className="diagnosis-list">
              {visibleDiagnoses.map((diagnosis) => (
                <article
                  key={diagnosis.diag_id}
                  className={`diagnosis-entry ${diagnosis.status}`}
                  data-testid="diagnosis-entry"
                >
                  <h3>
                    {diagnosis.adapter_version} · {diagnosis.tool}
                  </h3>
                  <p className="note">
                    {diagnosis.run_class} · {diagnosis.run_status} ·{" "}
                    {diagnosis.visibility} · {diagnosis.started_at}
                  </p>
                  <p
                    className={diagnosis.status === "available" ? "good" : "bad"}
                    data-testid="diagnosis-status"
                  >
                    {diagnosis.status}
                    {diagnosis.reason ? ` · ${diagnosis.reason}` : ""}
                  </p>
                  <p data-testid="diagnosis-attribution">
                    {diagnosis.attribution.summary}
                  </p>
                  <p className="sub">
                    窗口：{formatWindow(diagnosis.window_filter)} · 工具版本：
                    {diagnosis.version}
                  </p>
                  <ul className="rule-hits">
                    {diagnosis.rule_hits.map((hit) => (
                      <li
                        key={`${diagnosis.diag_id}-${hit.rule_id}`}
                        className={`rule-hit ${hit.status}`}
                        data-testid="rule-hit"
                      >
                        <strong>
                          {hit.rule_id}@{hit.rule_version}
                        </strong>{" "}
                        <span>{hit.status}</span>
                        <div>{hit.message}</div>
                        <div className="sub">
                          证据：{hit.evidence_refs.join(", ") || "—"}
                        </div>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          )}
          {visibleDiagnosticRuns.length > 0 ? (
            <div data-testid="diagnostic-runs">
              <h3>诊断运行（{visibleDiagnosticRuns.length} 条）</h3>
              <table>
                <thead>
                  <tr>
                    <th>run_id</th>
                    <th>工具</th>
                    <th>类别</th>
                    <th>状态</th>
                    <th>错误 / 原因</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleDiagnosticRuns.map((run) => (
                    <tr
                      key={run.run_id}
                      data-testid={`diagnostic-run-${run.run_id}`}
                      className={run.status === "succeeded" ? undefined : "failed"}
                    >
                      <td className="mono">{shortHash(run.run_id)}</td>
                      <td>{run.tool ?? "—"}</td>
                      <td>{run.run_class}</td>
                      <td className={run.status === "succeeded" ? "good" : "bad"}>
                        {run.status}
                      </td>
                      <td>{run.error_summary?.message ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

      {timingRuns.length > 0 ? (
        <section>
          <h2>运行记录（{timingRuns.length} 条）</h2>
          <table>
            <thead>
              <tr>
                <th>实现</th>
                <th>状态</th>
                <th>中位延迟</th>
                <th>IQR</th>
                <th>95% CI</th>
                <th>轮数 / 样本</th>
                <th>record_hash</th>
                <th>诊断</th>
              </tr>
            </thead>
            <tbody>
              {timingRuns.map((run) => {
                const view = viewByImpl.get(run.impl_id);
                const failed = run.status !== "succeeded";
                return (
                  <tr key={run.run_id} className={failed ? "failed" : undefined}>
                    <td>
                      <strong>{run.adapter_version}</strong>
                      <div className="sub">{shortHash(run.impl_id)}</div>
                    </td>
                    <td className={failed ? "bad" : "good"}>{run.status}</td>
                    <td>{formatMs(view?.value)}</td>
                    <td>
                      {view?.dispersion ? view.dispersion.iqr.toFixed(4) : "—"}
                    </td>
                    <td>{formatCi(view?.confidence_interval)}</td>
                    <td>
                      {view ? `${view.round_count} / ${view.sample_count}` : "—"}
                    </td>
                    <td className="mono">{shortHash(run.record_hash)}</td>
                    <td>
                      <button
                        type="button"
                        className="link-button"
                        data-testid={`run-diagnosis-${run.run_id}`}
                        onClick={() => setSelectedRunId(run.run_id)}
                      >
                        下钻
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ) : null}
    </main>
  );
}
