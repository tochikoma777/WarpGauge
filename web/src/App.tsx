import { useEffect, useMemo, useState } from "react";

import { ChartRenderer } from "./charts";
import { formatCi, formatMs, formatWatermark, shortHash } from "./format";
import type {
  ChartSpec,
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

export default function App() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [views, setViews] = useState<ViewMetric[]>([]);
  const [charts, setCharts] = useState<ChartSpec<unknown>[]>([]);
  const [environment, setEnvironment] = useState<Environment | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      getJson<{ runs: Run[] }>("/runs"),
      getJson<{ views: ViewMetric[] }>("/views"),
      getJson<{ charts: ChartSpec<unknown>[] }>("/charts"),
      getJson<Environment>("/environment").catch(() => null),
    ])
      .then(([runPayload, viewPayload, chartPayload, env]) => {
        setRuns(runPayload.runs);
        setViews(viewPayload.views);
        setCharts(chartPayload.charts);
        setEnvironment(env);
      })
      .catch((reason: Error) => setError(reason.message));
  }, []);

  const viewByImpl = useMemo(() => {
    const mapping = new Map<string, ViewMetric>();
    for (const view of views) {
      mapping.set(view.extensions.impl_id, view);
    }
    return mapping;
  }, [views]);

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
            <ChartRenderer key={chart.chart_id} chart={chart} />
          ))}
        </section>
      ) : null}

      {hasData ? (
        <p className="note" data-testid="diagnostics-not-run">
          诊断归因：阶段 3 实现；当前 not_run，不把 timeline / profiling 数字混入验收图。
        </p>
      ) : null}

      {runs.length > 0 ? (
        <section>
          <h2>运行记录（{runs.length} 条）</h2>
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
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => {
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
