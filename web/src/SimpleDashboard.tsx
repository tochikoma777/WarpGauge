import { useEffect, useMemo, useState } from "react";

import { ChartRenderer } from "./charts";
import {
  CHART_TYPE_LABELS,
  SIMPLE_CHART_TYPE_LABELS,
  componentLabel,
} from "./constants";
import type {
  ChartSpec,
  DtypeScope,
  ImplementationManifest,
} from "./types";

const SIMPLE_CHART_ORDER = [
  "pareto",
  "comparison",
  "heatmap",
  "stability",
  "roofline",
];

function dtypeScopeOf(charts: ChartSpec<unknown>[]): DtypeScope | null {
  for (const chart of charts) {
    const data = chart.data as { dtype_scope?: DtypeScope };
    if (data.dtype_scope) return data.dtype_scope;
  }
  return null;
}

export default function SimpleDashboard({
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
  onOpenDetailed,
}: {
  component: string;
  charts: ChartSpec<unknown>[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onSelectRun: (runId: string) => void;
  manifests?: Map<string, ImplementationManifest>;
  availableDtypes: string[];
  selectedDtype: string | null;
  onSelectDtype: (dtype: string | null) => void;
  diagnosedRunIds?: ReadonlySet<string>;
  highlightLineageRunId?: string | null;
  onOpenDetailed: (chartType: string) => void;
}) {
  const [chartType, setChartType] = useState("pareto");

  useEffect(() => {
    setChartType("pareto");
  }, [component]);

  const chartTypes = useMemo(() => {
    const present = new Set(charts.map((chart) => chart.chart_type));
    return SIMPLE_CHART_ORDER.filter((type) => present.has(type));
  }, [charts]);

  useEffect(() => {
    if (charts.length === 0) return;
    if (charts.some((chart) => chart.chart_type === chartType)) return;
    setChartType(chartTypes.includes("pareto") ? "pareto" : (chartTypes[0] ?? "pareto"));
  }, [chartType, chartTypes, charts]);

  const activeChart =
    charts.find((chart) => chart.chart_type === chartType) ?? null;
  const scope = dtypeScopeOf(charts);
  const dtypes =
    scope?.available && scope.available.length > 0
      ? scope.available
      : availableDtypes;
  const activeDtype = selectedDtype ?? scope?.selected ?? dtypes[0] ?? null;

  return (
    <section
      id="simple-dashboard"
      className="panel simple-dashboard"
      aria-busy={loading}
      data-testid="simple-dashboard"
    >
      <div className="section-head">
        <h2>性能仪表盘</h2>
        <button
          type="button"
          className="ghost-button compact-button"
          data-testid="open-detailed"
          onClick={() => onOpenDetailed(chartType)}
        >
          在详细版查看
        </button>
      </div>
      <div className="dashboard-toolbar" data-testid="simple-dtype-toolbar">
        <label className="control-field">
          <span>图表</span>
          <select
            data-testid="simple-chart-type-select"
            aria-label="图表类型"
            value={chartType}
            disabled={chartTypes.length === 0}
            onChange={(event) => setChartType(event.target.value)}
          >
            {chartTypes.map((type) => (
              <option key={type} value={type}>
                {SIMPLE_CHART_TYPE_LABELS[type] ?? CHART_TYPE_LABELS[type] ?? type}
              </option>
            ))}
          </select>
        </label>
        {dtypes.length > 0 ? (
          <label className="control-field">
            <span>dtype</span>
            <select
              data-testid="simple-dtype-select"
              value={activeDtype ?? ""}
              onChange={(event) => onSelectDtype(event.target.value)}
            >
              {dtypes.map((dtype) => (
                <option key={dtype} value={dtype}>
                  {dtype}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {scope ? (
          <span
            className="dtype-scope"
            data-testid="simple-dtype-scope"
            title={`全部可选 dtype：${scope.available.join(", ")}`}
          >
            {scope.selected} · {scope.impl_count_selected}/{scope.impl_count_total} 实现
          </span>
        ) : null}
      </div>
      {error ? (
        <div className="banner error" role="alert" data-testid="simple-charts-error">
          读取图表失败：{error}{" "}
          <button
            type="button"
            className="link-button"
            data-testid="retry-simple-charts"
            onClick={onRetry}
          >
            重试
          </button>
        </div>
      ) : loading ? (
        <p className="loading-state" role="status" aria-live="polite" data-testid="simple-charts-loading">
          正在读取图表…
        </p>
      ) : charts.length === 0 ? (
        <p className="empty" data-testid="simple-charts-empty">
          暂无图表数据
        </p>
      ) : activeChart ? (
        <div className="simple-chart-stage">
          <ChartRenderer
            chart={activeChart}
            onSelectRun={onSelectRun}
            manifests={manifests}
            diagnosedRunIds={diagnosedRunIds}
            highlightLineageRunId={highlightLineageRunId}
            minimal
          />
        </div>
      ) : (
        <p className="empty" data-testid="simple-chart-missing">
          当前没有可显示的简洁版图表
        </p>
      )}
    </section>
  );
}
