import { componentLabel } from "../constants";
import { formatCi, formatMs, shortHash } from "../format";
import type { Run, ViewMetric } from "../types";

export default function RunsPanel({
  timingRuns,
  viewByImpl,
  component,
  viewsLoading,
  viewsError,
  onRetryViews,
  onFocusRunDiagnosis,
}: {
  timingRuns: Run[];
  viewByImpl: Map<string, ViewMetric>;
  component: string;
  viewsLoading: boolean;
  viewsError: string | null;
  onRetryViews: () => void;
  onFocusRunDiagnosis: (runId: string) => void;
}) {
  if (timingRuns.length === 0) return null;
  return (
    <section id="runs" className="panel" aria-busy={viewsLoading}>
      <div className="section-head">
        <div>
          <h2>运行记录（{timingRuns.length} 条）</h2>
          <p className="note">
            同一组内的中位延迟、IQR 与 95% CI 由 RunRecord 派生；失败记录保留在表格中。
          </p>
        </div>
        <span className="section-chip">{componentLabel(component)}</span>
      </div>
      {viewsError ? (
        <div className="banner error" role="alert" data-testid="views-error">
          读取视图指标失败：{viewsError}{" "}
          <button type="button" className="link-button" data-testid="retry-views" onClick={onRetryViews}>
            重试
          </button>
        </div>
      ) : null}
      {viewsLoading ? (
        <p
          className="loading-state"
          role="status"
          aria-live="polite"
          aria-busy="true"
          data-testid="views-loading"
        >
          正在读取视图指标…
        </p>
      ) : null}
      <div className="table-wrap">
        <table>
          <caption>当前组件 timing 运行记录（含失败记录）</caption>
          <thead>
            <tr>
              <th scope="col">实现</th>
              <th scope="col">状态</th>
              <th scope="col">中位延迟</th>
              <th scope="col">IQR</th>
              <th scope="col">95% CI</th>
              <th scope="col">轮数 / 样本</th>
              <th scope="col">record_hash</th>
              <th scope="col">诊断</th>
            </tr>
          </thead>
          <tbody>
            {timingRuns.map((run) => {
              const view = viewByImpl.get(
                `${run.component ?? "attention"}:${run.impl_id}`,
              );
              const failed = run.status !== "succeeded";
              return (
                <tr
                  key={run.run_id}
                  className={failed ? "failed" : undefined}
                  data-visibility={run.visibility ?? "public"}
                >
                  <td>
                    <strong>{run.adapter_version}</strong>
                    <div className="sub">{shortHash(run.impl_id)}</div>
                  </td>
                  <td className={failed ? "bad" : "good"}>{run.status}</td>
                  <td>{formatMs(view?.value)}</td>
                  <td>{view?.dispersion ? view.dispersion.iqr.toFixed(4) : "—"}</td>
                  <td>{formatCi(view?.confidence_interval)}</td>
                  <td>{view ? `${view.round_count} / ${view.sample_count}` : "—"}</td>
                  <td className="mono">{shortHash(run.record_hash)}</td>
                  <td>
                    <button
                      type="button"
                      className="link-button"
                      data-testid={`run-diagnosis-${run.run_id}`}
                      onClick={() => onFocusRunDiagnosis(run.run_id)}
                    >
                      下钻
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
