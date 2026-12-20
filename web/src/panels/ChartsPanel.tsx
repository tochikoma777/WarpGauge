import { ChartRenderer } from "../charts";
import { componentLabel } from "../constants";
import type { ChartSpec, DtypeScope, ImplementationManifest } from "../types";

function dtypeScopeOf(charts: ChartSpec<unknown>[]): DtypeScope | null {
  for (const chart of charts) {
    const data = chart.data as { dtype_scope?: DtypeScope };
    if (data.dtype_scope) return data.dtype_scope;
  }
  return null;
}

export default function ChartsPanel({
  component,
  charts,
  loading,
  error,
  onRetry,
  onSelectRun,
  manifests,
  availableDtypes,
  selectedDtype,
  onSelectDtype,
  diagnosedRunIds,
  highlightLineageRunId,
  onExportReport,
  reportStatus,
}: {
  component: string;
  charts: ChartSpec<unknown>[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onSelectRun: (runId: string) => void;
  manifests?: Map<string, ImplementationManifest>;
  availableDtypes?: string[];
  selectedDtype?: string | null;
  onSelectDtype?: (dtype: string | null) => void;
  diagnosedRunIds?: ReadonlySet<string>;
  highlightLineageRunId?: string | null;
  onExportReport?: () => void;
  reportStatus?: string | null;
}) {
  const scope = dtypeScopeOf(charts);
  const dtypes =
    scope?.available && scope.available.length > 0
      ? scope.available
      : availableDtypes ?? [];
  const activeDtype = selectedDtype ?? scope?.selected ?? dtypes[0] ?? null;
  return (
    <section id="charts" className="panel charts-panel" aria-busy={loading}>
      <div className="section-head">
        <div>
          <h2>测量结果 · {componentLabel(component)}</h2>
          <p className="note">
            图表从 RunRecord / ViewMetric 派生，不落盘、不改写原始记录；失败点与未获得到位可见。
          </p>
        </div>
        <div className="section-actions">
          {reportStatus ? (
            <span
              className="report-status"
              role="status"
              aria-live="polite"
              data-testid="report-status"
            >
              {reportStatus}
            </span>
          ) : null}
          {onExportReport ? (
            <button
              type="button"
              className="primary-button compact-button"
              data-testid="export-report"
              onClick={onExportReport}
            >
              导出公开报告
            </button>
          ) : null}
          <span className="section-chip">
            {loading ? "加载中…" : `${charts.length} 张图`}
          </span>
        </div>
      </div>
      {dtypes.length > 0 ? (
        <div className="dtype-toolbar" data-testid="dtype-toolbar">
          <label className="component-picker">
            <span className="picker-label">图表 dtype</span>
            <select
              data-testid="dtype-select"
              value={activeDtype ?? ""}
              onChange={(event) => onSelectDtype?.(event.target.value)}
            >
              {dtypes.map((dtype) => (
                <option key={dtype} value={dtype}>
                  {dtype}
                </option>
              ))}
            </select>
          </label>
          {scope ? (
            <span className="dtype-scope" data-testid="dtype-scope">
              Pareto / 对比 / 稳定性当前展示 {scope.selected}：{scope.impl_count_selected} /{" "}
              {scope.impl_count_total} 个实现（其他 dtype {Math.max(0, scope.impl_count_total - scope.impl_count_selected)} 个见热力图与血缘；全部可选 dtype：{scope.available.join(", ")}）
            </span>
          ) : null}
        </div>
      ) : null}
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
              manifests={manifests}
              diagnosedRunIds={diagnosedRunIds}
              highlightLineageRunId={highlightLineageRunId}
            />
          ))}
        </div>
      )}
    </section>
  );
}
