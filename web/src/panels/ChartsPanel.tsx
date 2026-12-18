import { ChartRenderer } from "../charts";
import { componentLabel } from "../constants";
import type { ChartSpec } from "../types";

export default function ChartsPanel({
  component,
  charts,
  loading,
  error,
  onRetry,
  onSelectRun,
}: {
  component: string;
  charts: ChartSpec<unknown>[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onSelectRun: (runId: string) => void;
}) {
  return (
    <section id="charts" className="panel charts-panel" aria-busy={loading}>
      <div className="section-head">
        <div>
          <h2>测量结果 · {componentLabel(component)}</h2>
          <p className="note">
            图表从 RunRecord / ViewMetric 派生，不落盘、不改写原始记录；失败点与未获得到位可见。
          </p>
        </div>
        <span className="section-chip">
          {loading ? "加载中…" : `${charts.length} 张图`}
        </span>
      </div>
      {error ? (
        <div className="banner error" role="alert" data-testid="charts-error">
          读取图表失败：{error}{" "}
          <button type="button" className="link-button" data-testid="retry-charts" onClick={onRetry}>
            重试
          </button>
        </div>
      ) : loading ? (
        <p
          className="loading-state"
          role="status"
          aria-live="polite"
          aria-busy="true"
          data-testid="charts-loading"
        >
          正在读取 {componentLabel(component)} 图表…
        </p>
      ) : charts.length === 0 ? (
        <p className="empty" data-testid="charts-empty">
          暂无图表数据：先执行 warp-gauge run --recipe recipes/&lt;component&gt;_smoke.json --data tmp/runs。
        </p>
      ) : (
        <div className="charts" aria-label="图表">
          {charts.map((chart) => (
            <ChartRenderer
              key={chart.chart_id}
              chart={chart}
              onSelectRun={onSelectRun}
            />
          ))}
        </div>
      )}
    </section>
  );
}
