import { useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";

import {
  clampText,
  estimateTextWidth,
  formatSessionLabel,
  heatmapCellVisual,
  truncateTextToWidth,
} from "./chartUtils";
import { CHART_TYPE_LABELS } from "./constants";
import { copyText } from "./clipboard";
import { countPublicDataNodes, downloadSvg } from "./export";
import {
  formatChartConditions,
  formatCi,
  formatMs,
  formatRatio,
  formatWatermark,
  manifestSummary,
  shapeDefinitionText,
  shortHash,
} from "./format";
import type {
  ChartSpec,
  ComparisonData,
  FailurePoint,
  HeatmapData,
  ImplementationManifest,
  LineageData,
  ParetoData,
  ParetoPoint,
  RooflineData,
  StabilityData,
} from "./types";

const FALLBACK_WIDTH = 680;
const MAX_WIDTH = 760;

function useChartWidth(fallback = FALLBACK_WIDTH): {
  wrapRef: RefObject<HTMLDivElement>;
  width: number;
} {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const measure = () => {
      const measured =
        node.clientWidth ||
        (typeof node.getBoundingClientRect === "function"
          ? node.getBoundingClientRect().width
          : 0);
      if (measured > 0) {
        setWidth(Math.round(Math.min(MAX_WIDTH, Math.max(300, measured))));
      }
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      return () => observer.disconnect();
    }
    if (typeof window !== "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    return undefined;
  }, [fallback]);
  return { wrapRef, width };
}

function ticks(max: number, count = 4): number[] {
  if (!Number.isFinite(max) || max <= 0) {
    return [0];
  }
  return Array.from({ length: count + 1 }, (_, index) => (max * index) / count);
}

const RETEST_LINKS: Record<string, string[]> = {
  pareto: ["comparison", "heatmap"],
  comparison: ["pareto", "stability"],
  heatmap: ["comparison", "pareto"],
  stability: ["comparison", "stability"],
};

function retestLinksFor(chartType: string): Array<[string, string]> {
  const types = RETEST_LINKS[chartType] ?? ["comparison"];
  return [
    ["#rule-guide-panel", "查看规则引导"],
    ...types.map((type): [string, string] => [
      `#chart-${type}`,
      CHART_TYPE_LABELS[type] ?? type,
    ]),
  ];
}

function keySelect(event: { key: string }): boolean {
  return event.key === "Enter" || event.key === " ";
}

const SIMPLE_SELECTION_HIDDEN_LABELS = new Set([
  "可见性",
  "实现 ID",
  "manifest 名称",
  "语言 / 许可证",
  "来源",
  "adapter / manifest",
]);

function ChartSelection({
  title,
  items,
  sourceHashes,
  links,
  onSelectRun,
  runId,
  testId,
  minimal = false,
}: {
  title: string;
  items: Array<[string, string]>;
  sourceHashes?: string[];
  links: Array<[string, string]>;
  onSelectRun?: (runId: string) => void;
  runId?: string;
  testId: string;
  minimal?: boolean;
}) {
  const visibleItems = minimal
    ? items.filter(([label]) => !SIMPLE_SELECTION_HIDDEN_LABELS.has(label))
    : items;
  return (
    <div className={`chart-selection${minimal ? " minimal" : ""}`} data-testid={testId}>
      <strong>{title}</strong>
      <dl className="selection-grid">
        {visibleItems.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {!minimal && sourceHashes && sourceHashes.length > 0 ? (
        <p className="sub mono">来源记录：{sourceHashes.map(shortHash).join(", ")}</p>
      ) : null}
      {minimal ? null : (
        <div className="selection-actions">
          {runId && onSelectRun ? (
            <button
              type="button"
              className="link-button"
              data-testid="selection-diagnosis"
              onClick={() => onSelectRun(runId)}
            >
              定位诊断
            </button>
          ) : null}
          {links.map(([href, label]) => (
            <a key={href} href={href} className="chip-link">
              {label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function FailureList({
  points,
  onSelectRun,
}: {
  points: FailurePoint[];
  onSelectRun?: (runId: string) => void;
}) {
  if (points.length === 0) {
    return null;
  }
  return (
    <div className="failure-block" data-testid="failure-points">
      <h4>失败记录（保留并可见）</h4>
      <ul>
        {points.map((point) => (
          <li key={point.record_hash} data-visibility={point.visibility}>
            <strong>{point.adapter_version ?? shortHash(point.impl_id)}</strong>{" "}
            <span className="bad">{point.status}</span>{" "}
            <span className="mono">{shortHash(point.record_hash)}</span>
            {point.error_summary ? ` · ${point.error_summary.message}` : ""}
            {onSelectRun ? (
              <button
                type="button"
                className="link-button failure-drill"
                data-testid={`failure-select-${point.run_id}`}
                onClick={() => onSelectRun(point.run_id)}
              >
                定位诊断
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ChartTable({
  caption,
  headers,
  rows,
}: {
  caption: string;
  headers: string[];
  rows: ReactNode[][];
}) {
  return (
    <div className="table-wrap">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type ChartCardProps = {
  chart: ChartSpec<unknown>;
  svgRef: RefObject<SVGSVGElement | null>;
  exportName: string;
  children: ReactNode;
  dataTable?: ReactNode;
  onSelectRun?: (runId: string) => void;
  minimal?: boolean;
};

function ChartCard({
  chart,
  svgRef,
  exportName,
  children,
  dataTable,
  onSelectRun,
  minimal = false,
}: ChartCardProps) {
  const [exportBlocked, setExportBlocked] = useState<string | null>(null);
  useEffect(() => {
    setExportBlocked(null);
  }, [chart.chart_id, chart.data, chart.status]);
  return (
    <article
      id={`chart-${chart.chart_type}`}
      className={`chart-card chart-${chart.status}`}
      data-testid={`chart-${chart.chart_type}`}
      data-chart-id={chart.chart_id}
      data-chart-status={chart.status}
    >
      <header>
        <div>
          <h3>{chart.title}</h3>
          {minimal ? null : <p className="question">{chart.question}</p>}
        </div>
        <span className={`badge ${chart.status}`}>{chart.status}</span>
      </header>
      {minimal ? null : (
        <>
          <p className="watermark chart-conditions" data-testid="chart-watermark">
            <span className="meta-label">图表水印</span>
            {formatChartConditions(chart.watermark)}
          </p>
          <details className="watermark-details" data-testid="chart-watermark-details">
            <summary>完整水印（环境 / env_id / 协议 / 条件）</summary>
            <p className="sub">{formatWatermark(chart.watermark)}</p>
          </details>
        </>
      )}
      {chart.status !== "available" ? (
        <p className="chart-state" data-testid="chart-state">
          {chart.status}: {chart.reason}
        </p>
      ) : null}
      <div className="chart-body">{children}</div>
      {!minimal && dataTable ? (
        <details className="chart-data-table" data-testid={`chart-table-${chart.chart_type}`}>
          <summary>查看数据表（可访问文本替代）</summary>
          {dataTable}
        </details>
      ) : null}
      {minimal ? null : (
        <FailureList points={chart.failure_points} onSelectRun={onSelectRun} />
      )}
      {minimal ? null : (
      <footer>
        <button
          type="button"
          data-testid="export-svg"
          disabled={Boolean(exportBlocked)}
          onClick={() => {
            const svg = svgRef.current;
            if (!svg) return;
            const counts = countPublicDataNodes(svg);
            if (counts.total > 0 && counts.public === 0) {
              setExportBlocked(
                "当前图表数据全部为 private / closed（公开可见节点为 0），已阻止导出只剩坐标轴的空图；请使用本地视图查看或先产生公开数据。",
              );
              return;
            }
            downloadSvg(svg, `${exportName}.svg`, { publicOnly: true });
          }}
        >
          导出 SVG（公开）
        </button>
        <span className="note">导出会过滤 private / closed 实现并内嵌样式；全部被过滤时阻止导出空图</span>
        {exportBlocked ? (
          <p className="note bad" role="alert" data-testid="export-blocked">
            {exportBlocked}
          </p>
        ) : null}
      </footer>
      )}
    </article>
  );
}

function manifestItems(
  manifests: Map<string, ImplementationManifest> | undefined,
  implId: string,
): Array<[string, string]> {
  const summary = manifestSummary(manifests?.get(implId), implId);
  return [
    ["manifest 名称", summary.name],
    ["语言 / 许可证", `${summary.language} · ${summary.license}`],
    ["来源", summary.source],
  ];
}

export function ParetoChart({
  chart,
  onSelectRun,
  manifests,
  minimal = false,
}: {
  minimal?: boolean;
  chart: ChartSpec<ParetoData>;
  onSelectRun?: (runId: string) => void;
  manifests?: Map<string, ImplementationManifest>;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { wrapRef, width } = useChartWidth();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewRange, setViewRange] = useState({ start: 0, end: 1 });
  useEffect(() => {
    setViewRange({ start: 0, end: 1 });
    setSelectedId(null);
  }, [chart.chart_id]);
  const points = chart.data.points.filter(
    (point): point is ParetoPoint & { median_ms: number } =>
      point.median_ms !== null,
  );
  const selected = points.find((point) => point.impl_id === selectedId) ?? null;
  const left = width < 420 ? 44 : 64;
  const right = width < 420 ? 12 : 24;
  const top = 26;
  const bottom = 48;
  const height = 252;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const max = Math.max(1e-9, ...points.map((point) => point.median_ms)) * 1.15;
  const rangeStart = viewRange.start * max;
  const rangeEnd = viewRange.end * max;
  const rangeSpan = Math.max(1e-12, rangeEnd - rangeStart);
  const x = (value: number) =>
    left + ((value - rangeStart) / rangeSpan) * plotWidth;
  const y = (value: number) => top + (1 - value) * plotHeight;
  const clampRange = (start: number, span: number) => {
    const boundedSpan = Math.min(1, Math.max(0.04, span));
    const boundedStart = Math.min(1 - boundedSpan, Math.max(0, start));
    return { start: boundedStart, end: boundedStart + boundedSpan };
  };
  const selectPoint = (point: ParetoPoint & { median_ms: number }) => {
    setSelectedId(point.impl_id);
    if (point.median_ms < rangeStart || point.median_ms > rangeEnd) {
      const span = viewRange.end - viewRange.start;
      const center = point.median_ms / max;
      setViewRange(clampRange(center - span / 2, span));
    }
  };
  const zoomBy = (factor: number) => {
    setViewRange((previous) => {
      const span = previous.end - previous.start;
      const nextSpan = span * factor;
      const focus = selected
        ? selected.median_ms / max
        : (previous.start + previous.end) / 2;
      const clampedFocus = Math.min(previous.end, Math.max(previous.start, focus));
      return clampRange(clampedFocus - nextSpan / 2, nextSpan);
    });
  };
  const panBy = (direction: 1 | -1) => {
    setViewRange((previous) => {
      const span = previous.end - previous.start;
      return clampRange(previous.start + direction * span * 0.25, span);
    });
  };
  const tickValues = Array.from(
    { length: (width < 420 ? 3 : 4) + 1 },
    (_, index) => rangeStart + (rangeSpan * index) / (width < 420 ? 3 : 4),
  );
  const tickDecimals = rangeSpan < 0.2 ? 3 : 2;
  const adapterCounts = new Map<string, number>();
  for (const point of points) {
    const key = point.adapter_version ?? shortHash(point.impl_id);
    adapterCounts.set(key, (adapterCounts.get(key) ?? 0) + 1);
  }
  const pointLabelText = (point: ParetoPoint) => {
    const base = point.adapter_version ?? shortHash(point.impl_id);
    return (adapterCounts.get(base) ?? 0) > 1
      ? `${base} · ${shortHash(point.impl_id).slice(0, 6)}`
      : base;
  };
  const pointPositions = new Map<
    string,
    { cx: number; cy: number; baseY: number }
  >();
  for (const correctness of ["passed", "failed"]) {
    const group = points
      .filter((point) => point.correctness === correctness)
      .sort((left, right) => left.median_ms - right.median_ms);
    const baseY = y(correctness === "passed" ? 1 : 0);
    const direction = correctness === "passed" ? 1 : -1;
    const lanes: number[][] = [];
    for (const point of group) {
      const cx = x(point.median_ms);
      let lane = 0;
      while (
        (lanes[lane] ?? []).some((otherX) => Math.abs(otherX - cx) < 26)
      ) {
        lane += 1;
      }
      lanes[lane] = [...(lanes[lane] ?? []), cx];
      pointPositions.set(point.impl_id, {
        cx,
        cy: baseY + direction * lane * 17,
        baseY,
      });
    }
  }

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`pareto-${chart.chart_id.slice(0, 8)}`}
      minimal={minimal}
      onSelectRun={onSelectRun}
      dataTable={
        <ChartTable
          caption={`Pareto 数据 · ${chart.title}`}
          headers={["实现", "正确性", "中位延迟", "失败率", "样本 / 轮数", "可见性", "impl_id"]}
          rows={chart.data.points.map((point) => [
            point.adapter_version ?? shortHash(point.impl_id),
            point.correctness,
            formatMs(point.median_ms),
            `${(point.failure_rate.rate * 100).toFixed(1)}%（${point.failure_rate.failed}/${point.failure_rate.total}）`,
            `${point.sample_count} / ${point.round_count}`,
            point.visibility,
            shortHash(point.impl_id),
          ])}
        />
      }
    >
      <p className="chart-legend" data-testid="pareto-legend">
        <span><i className="legend-dot point-good" />{minimal ? "通过" : "通过正确性"}</span>
        <span><i className="legend-dot point-bad" />{minimal ? "未通过" : "未通过"}</span>
        {minimal ? null : <span>点击圆点查看记录与失败率</span>}
      </p>
      <div className="pareto-zoom" data-testid="pareto-zoom" role="group" aria-label="Pareto 横轴缩放">
        <button
          type="button"
          className="zoom-button"
          data-testid="pareto-zoom-in"
          disabled={viewRange.end - viewRange.start <= 0.0401}
          onClick={() => zoomBy(0.5)}
        >
          放大 +
        </button>
        <button
          type="button"
          className="zoom-button"
          data-testid="pareto-zoom-out"
          disabled={viewRange.end - viewRange.start >= 0.9999}
          onClick={() => zoomBy(2)}
        >
          缩小 −
        </button>
        <button
          type="button"
          className="zoom-button"
          data-testid="pareto-pan-left"
          disabled={viewRange.start <= 0.0001}
          onClick={() => panBy(-1)}
        >
          ← 低延迟
        </button>
        <button
          type="button"
          className="zoom-button"
          data-testid="pareto-pan-right"
          disabled={viewRange.end >= 0.9999}
          onClick={() => panBy(1)}
        >
          高延迟 →
        </button>
        <button
          type="button"
          className="zoom-button"
          data-testid="pareto-zoom-reset"
          disabled={viewRange.start <= 0.0001 && viewRange.end >= 0.9999}
          onClick={() => setViewRange({ start: 0, end: 1 })}
        >
          重置
        </button>
        <span className="sub" data-testid="pareto-range">
          横轴范围 {formatMs(rangeStart)} – {formatMs(rangeEnd)}
          {selected ? "（以选中点为中心）" : ""}
        </span>
      </div>
      <div className="chart-svg-wrap" ref={wrapRef}>
        <svg
          ref={svgRef}
          width="100%"
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-label={chart.title}
        >
          <desc>{`chart ${chart.chart_id}; sources ${chart.source_record_hashes.join(",")}`}</desc>
          <line
            x1={left}
            y1={y(0)}
            x2={width - right}
            y2={y(0)}
            className="axis-line"
          />
          <line
            x1={left}
            y1={top}
            x2={left}
            y2={y(0)}
            className="axis-line"
          />
          {tickValues.map((tick) => (
            <g key={tick}>
              <line
                x1={x(tick)}
                y1={top}
                x2={x(tick)}
                y2={y(0)}
                className="grid-line"
              />
              <line
                x1={x(tick)}
                y1={y(0)}
                x2={x(tick)}
                y2={y(0) + 4}
                className="axis-line"
              />
              <text x={x(tick)} y={height - 26} textAnchor="middle" className="tick">
                {tick.toFixed(tickDecimals)}
              </text>
            </g>
          ))}
          {[0, 0.5, 1].map((value) => (
            <line
              key={`grid-${value}`}
              x1={left}
              y1={y(value)}
              x2={width - right}
              y2={y(value)}
              className="grid-line"
            />
          ))}
          {[0, 0.5, 1].map((value) => (
            <g key={value}>
              <line
                x1={left - 4}
                y1={y(value)}
                x2={left}
                y2={y(value)}
                className="axis-line"
              />
              <text x={left - 10} y={y(value) + 4} textAnchor="end" className="tick">
                {value.toFixed(1)}
              </text>
            </g>
          ))}
          <text x={width / 2} y={height - 7} textAnchor="middle" className="axis-label">
            {viewRange.start <= 0.0001
              ? "中位延迟 / ms（轴从 0 开始）"
              : `中位延迟 / ms（缩放范围 ${formatMs(rangeStart)} – ${formatMs(rangeEnd)}）`}
          </text>
          <text
            x={16}
            y={height / 2}
            transform={`rotate(-90 16 ${height / 2})`}
            textAnchor="middle"
            className="axis-label"
          >
            正确性
          </text>
          {points
            .map((point, index) => ({ point, index }))
            .filter(
              ({ point }) =>
                point.median_ms >= rangeStart && point.median_ms <= rangeEnd,
            )
            .map(({ point, index }) => {
            const position = pointPositions.get(point.impl_id);
            const cx = position?.cx ?? x(point.median_ms);
            const cy =
              position?.cy ?? y(point.correctness === "passed" ? 1 : 0);
            const baseY =
              position?.baseY ?? y(point.correctness === "passed" ? 1 : 0);
            return (
              <g
                key={point.impl_id}
                data-visibility={point.visibility}
                className={`selectable${selectedId === point.impl_id ? " selected" : ""}`}
                role="button"
                tabIndex={0}
                aria-label={`${point.adapter_version ?? shortHash(point.impl_id)} 中位延迟 ${formatMs(point.median_ms)}`}
                aria-pressed={selectedId === point.impl_id}
                onClick={() => selectPoint(point)}
                onKeyDown={(event) => {
                  if (keySelect(event)) {
                    event.preventDefault();
                    selectPoint(point);
                  }
                }}
              >
                <title>
                  {point.adapter_version ?? shortHash(point.impl_id)} · 中位{" "}
                  {formatMs(point.median_ms)} · 正确性 {point.correctness} · 失败率{" "}
                  {(point.failure_rate.rate * 100).toFixed(1)}% · {point.visibility}
                </title>
                {Math.abs(cy - baseY) > 0.1 ? (
                  <line
                    x1={cx}
                    y1={baseY}
                    x2={cx}
                    y2={cy}
                    className={`point-stem point-stem-${point.correctness}`}
                  />
                ) : null}
                <circle
                  cx={cx}
                  cy={cy}
                  r={selectedId === point.impl_id ? 11 : 9}
                  className={point.correctness === "passed" ? "point-good" : "point-bad"}
                />
                <text
                  x={cx}
                  y={cy + 4}
                  textAnchor="middle"
                  className="point-index"
                >
                  {index + 1}
                </text>
              </g>
            );
          })}
          {points.length === 0 ? (
            <text x={width / 2} y={height / 2} textAnchor="middle" className="empty-svg">
              无可比延迟点
            </text>
          ) : points.filter(
              (point) =>
                point.median_ms >= rangeStart && point.median_ms <= rangeEnd,
            ).length === 0 ? (
            <text x={width / 2} y={height / 2} textAnchor="middle" className="empty-svg">
              当前缩放范围内无数据点，请缩小或平移
            </text>
          ) : null}
        </svg>
      </div>
      <ol className="pareto-key" data-testid="pareto-key" aria-label="Pareto 点编号对应实现">
        {points.map((point, index) =>
          minimal ? (
            <li key={point.impl_id}>
              <span
                className={`pareto-key-item static${selectedId === point.impl_id ? " selected" : ""}`}
              >
                <span className="pareto-key-index">{index + 1}</span>
                <span>{pointLabelText(point)}</span>
                <span className="sub">{formatMs(point.median_ms)}</span>
              </span>
            </li>
          ) : (
            <li key={point.impl_id}>
              <button
                type="button"
                className={`pareto-key-item${selectedId === point.impl_id ? " selected" : ""}`}
                data-testid={`pareto-key-${point.impl_id}`}
                onClick={() => selectPoint(point)}
              >
                <span className="pareto-key-index">{index + 1}</span>
                <span>{pointLabelText(point)}</span>
                <span className="sub">{formatMs(point.median_ms)}</span>
              </button>
            </li>
          ),
        )}
      </ol>
      {selected ? (
        <ChartSelection
          title={`选中实现：${selected.adapter_version ?? shortHash(selected.impl_id)}`}
          items={[
            ["中位延迟", formatMs(selected.median_ms)],
            ["正确性", selected.correctness],
            ["失败率", `${(selected.failure_rate.rate * 100).toFixed(1)}%（${selected.failure_rate.failed}/${selected.failure_rate.total}）`],
            ["样本 / 轮数", `${selected.sample_count} / ${selected.round_count}`],
            ["可见性", selected.visibility],
            ["实现 ID", shortHash(selected.impl_id)],
            ...manifestItems(manifests, selected.impl_id),
          ]}
          sourceHashes={selected.source_record_hashes}
          links={retestLinksFor("pareto")}
          onSelectRun={onSelectRun}
          testId="pareto-selection"
          minimal={minimal}
        />
      ) : null}
      {minimal ? null : (
      <p className="note">
        只画通过正确性门禁的实现；失败记录在卡片底部保留，不进入延迟比较。圆点内编号对应下方可点击列表（同 adapter 多点附加 impl_id 短后缀）；同一正确性行内拥挤的点做轻微纵向错位并用细线回指原行。支持横轴放大 / 缩小 / 左右平移（放大以选中点或当前范围中心为中心），缩放后范围与刻度实时更新。
      </p>
      )}
    </ChartCard>
  );
}

export function ComparisonChart({
  chart,
  onSelectRun,
  manifests,
  minimal = false,
}: {
  minimal?: boolean;
  chart: ChartSpec<ComparisonData>;
  onSelectRun?: (runId: string) => void;
  manifests?: Map<string, ImplementationManifest>;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { wrapRef, width } = useChartWidth();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const series = [...chart.data.series].sort((left, right) => {
    const leftValue = left.median_ms ?? Number.POSITIVE_INFINITY;
    const rightValue = right.median_ms ?? Number.POSITIVE_INFINITY;
    return leftValue - rightValue || left.impl_id.localeCompare(right.impl_id);
  });
  const selected = series.find((item) => item.impl_id === selectedId) ?? null;
  const narrow = width < 480;
  const left = narrow ? Math.max(84, Math.min(116, width * 0.34)) : 150;
  const right = narrow ? 64 : 124;
  const rowHeight = narrow ? 58 : 52;
  const height = Math.max(170, 36 + series.length * rowHeight);
  const plotWidth = Math.max(48, width - left - right);
  const max =
    Math.max(
      1e-9,
      ...series.flatMap((item) => [
        item.median_ms ?? 0,
        item.confidence_interval?.upper ?? 0,
      ]),
    ) * 1.15;
  const x = (value: number) => left + (value / max) * plotWidth;

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`comparison-${chart.chart_id.slice(0, 8)}`}
      minimal={minimal}
      onSelectRun={onSelectRun}
      dataTable={
        <ChartTable
          caption={`逐实现对比数据 · ${chart.title}（延迟单位 ms；误差棒为 95% CI；按中位延迟从低到高排序）`}
          headers={["实现", "中位延迟 (ms)", "95% CI (ms)", "IQR / MAD", "状态", "样本 / 轮数", "可见性", "impl_id"]}
          rows={series.map((item) => [
            item.adapter_version ?? shortHash(item.impl_id),
            formatMs(item.median_ms),
            formatCi(item.confidence_interval),
            item.dispersion
              ? `${item.dispersion.iqr.toFixed(4)} / ${item.dispersion.mad.toFixed(4)}`
              : "—",
            `${item.status}${item.reason ? ` · ${item.reason}` : ""}`,
            `${item.sample_count} / ${item.round_count}`,
            item.visibility,
            shortHash(item.impl_id),
          ])}
        />
      }
    >
      <p className="chart-legend" data-testid="comparison-legend">
        <span><i className="legend-bar" />{minimal ? "中位延迟" : "中位延迟（从 0 起）"}</span>
        <span><i className="legend-ci" />{minimal ? "95% CI" : "95% CI 误差棒（与蓝条中心对齐）"}</span>
        {minimal ? null : <span>按中位延迟升序；缺失 CI 留空不估算</span>}
      </p>
      <div className="chart-svg-wrap" ref={wrapRef}>
        <svg
          ref={svgRef}
          width="100%"
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-label={chart.title}
        >
          <desc>{`chart ${chart.chart_id}; sources ${chart.source_record_hashes.join(",")}`}</desc>
          <line
            x1={left}
            y1={12}
            x2={left}
            y2={height - 30}
            className="axis-line"
          />
          {ticks(max, narrow ? 3 : 4).map((tick) => (
            <g key={tick}>
              <line
                x1={x(tick)}
                y1={height - 30}
                x2={x(tick)}
                y2={height - 26}
                className="axis-line"
              />
              <text
                x={x(tick)}
                y={height - 10}
                textAnchor="middle"
                className="tick"
              >
                {tick.toFixed(2)}
              </text>
            </g>
          ))}
          {series.map((item, index) => {
            const top = 18 + index * rowHeight;
            const median = item.median_ms;
            const labelText = item.adapter_version ?? shortHash(item.impl_id);
            const displayLabel = truncateTextToWidth(labelText, left - 16, 12);
            const barY = narrow ? top + 18 : top;
            const barHeight = narrow ? 16 : 20;
            const barCenterY = barY + barHeight / 2;
            const ciText = formatCi(item.confidence_interval);
            const barLabel = formatMs(median);
            const labelGap = 10;
            const overflowLabel =
              median !== null &&
              x(median) + labelGap + estimateTextWidth(barLabel) > width - right;
            const barLabelX =
              median === null
                ? left + 8
                : overflowLabel
                  ? Math.max(left + 6, x(median) - labelGap)
                  : x(median) + labelGap;
            const barLabelAnchor = overflowLabel ? "end" : "start";
            return (
              <g
                key={item.impl_id}
                data-visibility={item.visibility}
                className={`selectable${selectedId === item.impl_id ? " selected" : ""}`}
                role="button"
                tabIndex={0}
                aria-label={`${labelText} ${formatMs(median)}`}
                aria-pressed={selectedId === item.impl_id}
                onClick={() => setSelectedId(item.impl_id)}
                onKeyDown={(event) => {
                  if (keySelect(event)) {
                    event.preventDefault();
                    setSelectedId(item.impl_id);
                  }
                }}
              >
                <title>
                  {labelText} · 中位 {formatMs(median)} · 95% CI {ciText} ·{" "}
                  {item.status}
                  {item.reason ? `: ${item.reason}` : ""}
                </title>
                {selectedId === item.impl_id ? (
                  <rect
                    className="comparison-row-highlight"
                    x={4}
                    y={top - 5}
                    width={Math.max(20, width - 8)}
                    height={rowHeight - 4}
                    rx={10}
                  />
                ) : null}
                <text x={12} y={top + 14} className="point-label">
                  {displayLabel}
                </text>
                <text x={12} y={top + 28} className="tick">
                  {shortHash(item.impl_id)}
                </text>
                {median !== null ? (
                  <>
                    <rect
                      x={left}
                      y={barY}
                      width={Math.max(1, x(median) - left)}
                      height={barHeight}
                      rx={4}
                      className="bar"
                    />
                    <text
                      x={barLabelX}
                      y={narrow ? barY + barHeight / 2 + 4 : barY - 8}
                      textAnchor={barLabelAnchor}
                      className="point-label bar-label"
                    >
                      {barLabel}
                    </text>
                    {item.confidence_interval ? (
                      <g className="error-bar">
                        <line
                          x1={x(item.confidence_interval.lower)}
                          y1={barCenterY}
                          x2={x(item.confidence_interval.upper)}
                          y2={barCenterY}
                        />
                        <line
                          x1={x(item.confidence_interval.lower)}
                          y1={barCenterY - 6}
                          x2={x(item.confidence_interval.lower)}
                          y2={barCenterY + 6}
                        />
                        <line
                          x1={x(item.confidence_interval.upper)}
                          y1={barCenterY - 6}
                          x2={x(item.confidence_interval.upper)}
                          y2={barCenterY + 6}
                        />
                      </g>
                    ) : null}
                    {narrow ? (
                      <text x={left} y={top + 46} className="tick">
                        95% CI {ciText}
                      </text>
                    ) : (
                      <text x={width - 6} y={top + 15} textAnchor="end" className="tick">
                        {ciText}
                      </text>
                    )}
                  </>
                ) : (
                  <text x={left} y={barY + 14} className="bad">
                    {item.status}: {item.reason}
                  </text>
                )}
              </g>
            );
          })}
          {series.length === 0 ? (
            <text x={width / 2} y={height / 2} textAnchor="middle" className="empty-svg">
              无可比实现
            </text>
          ) : null}
        </svg>
      </div>
      {selected ? (
        <ChartSelection
          title={`选中实现：${selected.adapter_version ?? shortHash(selected.impl_id)}`}
          items={[
            ["中位延迟", formatMs(selected.median_ms)],
            ["95% CI", formatCi(selected.confidence_interval)],
            [
              "离散度 IQR/MAD",
              selected.dispersion
                ? `${selected.dispersion.iqr.toFixed(4)} / ${selected.dispersion.mad.toFixed(4)}`
                : "—",
            ],
            ["状态", `${selected.status}${selected.reason ? ` · ${selected.reason}` : ""}`],
            ["样本 / 轮数", `${selected.sample_count} / ${selected.round_count}`],
            ["可见性", selected.visibility],
            ...manifestItems(manifests, selected.impl_id),
          ]}
          sourceHashes={selected.source_record_hashes}
          links={retestLinksFor("comparison")}
          onSelectRun={onSelectRun}
          testId="comparison-selection"
          minimal={minimal}
        />
      ) : null}
      {minimal ? null : (
      <p className="note">
        条形从 0 起不截断坐标轴；误差棒为 95% CI 并与蓝条中心对齐；缺失 CI 留空，不用估算补齐。长名称截断并在详情/数据表保留完整值。
      </p>
      )}
    </ChartCard>
  );
}

export function HeatmapChart({
  chart,
  onSelectRun,
  manifests,
  minimal = false,
}: {
  minimal?: boolean;
  chart: ChartSpec<HeatmapData>;
  onSelectRun?: (runId: string) => void;
  manifests?: Map<string, ImplementationManifest>;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { wrapRef, width } = useChartWidth();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedImpl, setSelectedImpl] = useState<string | null>(null);
  const { shape_ids: shapeIds, dtypes, cells: allCells, shape_definitions } = chart.data;
  const implIds =
    chart.data.impl_ids && chart.data.impl_ids.length > 0
      ? chart.data.impl_ids
      : Array.from(new Set(allCells.map((cell) => cell.impl_id))).sort();
  const activeImpl =
    selectedImpl && implIds.includes(selectedImpl)
      ? selectedImpl
      : implIds[0] ?? null;
  const cells = allCells.filter((cell) => !activeImpl || cell.impl_id === activeImpl);
  const selected = cells.find(
    (cell) => `${cell.shape_id}-${cell.dtype}-${cell.impl_id}` === selectedKey,
  ) ?? null;
  const max = Math.max(1e-9, ...cells.map((cell) => cell.median_ms ?? 0));
  const narrow = width < 420;
  const left = narrow ? Math.max(88, Math.min(108, width * 0.28)) : 132;
  const right = 10;
  const top = 38;
  const minCellWidth = narrow ? 74 : 96;
  const cellWidth = Math.max(
    minCellWidth,
    (width - left - right) / Math.max(1, dtypes.length),
  );
  const cellHeight = narrow ? 46 : 48;
  const svgWidth = Math.max(width, left + Math.max(1, dtypes.length) * cellWidth + right);
  const height = Math.max(170, top + Math.max(1, shapeIds.length) * cellHeight + 12);
  const needsScroll = svgWidth > width + 1;
  const activeAdapter =
    cells.find((cell) => cell.impl_id === activeImpl)?.adapter_version ?? null;

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`heatmap-${chart.chart_id.slice(0, 8)}`}
      minimal={minimal}
      onSelectRun={onSelectRun}
      dataTable={
        <ChartTable
          caption={`shape × dtype 热力数据 · ${chart.title}（按实现拆分，不混算；延迟单位 ms）`}
          headers={["实现", "adapter", "shape", "dtype", "状态", "失败 / 状态原因", "中位延迟 (ms)", "样本数", "可见性", "impl_id"]}
          rows={allCells.map((cell) => [
            manifestSummary(manifests?.get(cell.impl_id), cell.impl_id).name,
            cell.adapter_version ?? "—",
            cell.shape_id,
            cell.dtype,
            cell.status,
            cell.reason ?? "—",
            formatMs(cell.median_ms),
            cell.sample_count,
            cell.visibility ?? "public",
            shortHash(cell.impl_id),
          ])}
        />
      }
    >
      <div className="heatmap-controls" data-testid="heatmap-controls">
        <label className="component-picker">
          <span className="picker-label">实现</span>
          <select
            data-testid="heatmap-impl-select"
            value={activeImpl ?? ""}
            onChange={(event) => {
              setSelectedImpl(event.target.value);
              setSelectedKey(null);
            }}
          >
            {implIds.map((implId) => {
              const sample = allCells.find((cell) => cell.impl_id === implId);
              const summary = manifestSummary(manifests?.get(implId), implId);
              return (
                <option key={implId} value={implId}>
                  {summary.name} · {sample?.adapter_version ?? "unknown"} · {shortHash(implId)}
                </option>
              );
            })}
          </select>
        </label>
        {minimal ? null : (
          <span className="note" data-testid="heatmap-impl-note">
            按实现拆分展示（同一 shape × dtype 不混算不同实现）；当前 {activeAdapter ?? "unknown"} ·{" "}
            {manifestSummary(manifests?.get(activeImpl ?? ""), activeImpl ?? undefined).name}
          </span>
        )}
      </div>
      <div className={`heat-legend${minimal ? " compact" : ""}`} data-testid="heat-legend">
        {minimal ? null : <span>色阶（ms；相对当前实现最大中位延迟）：</span>}
        {[0, 1, 2, 3, 4].map((level) => (
          <span key={level} className="heat-legend-item">
            <i className={`heat-swatch heat-${level}`} />
            {level === 0 && !minimal ? "低" : level === 4 && !minimal ? "高" : ""}
          </span>
        ))}
        <span
          className="heat-legend-item"
          title={minimal ? "failed：失败单元格" : undefined}
          aria-label={minimal ? "failed：失败单元格" : undefined}
        >
          <i className="heat-swatch heat-failed" />
          {minimal ? null : "failed"}
        </span>
        <span
          className="heat-legend-item"
          title={minimal ? "missing / not_available：无可用数据" : undefined}
          aria-label={minimal ? "missing / not_available：无可用数据" : undefined}
        >
          <i className="heat-swatch heat-missing" />
          {minimal ? null : "missing / not_available"}
        </span>
      </div>
      {shape_definitions && Object.keys(shape_definitions).length > 0 ? (
        <details className="shape-definitions" data-testid="shape-definitions">
          <summary>
            {minimal
              ? `Shape 数值（${Object.keys(shape_definitions).length}）`
              : `shape 定义说明（${Object.keys(shape_definitions).length} 个）`}
          </summary>
          <dl className="build-meta">
            {Object.entries(shape_definitions).map(([shapeId, definition]) => (
              <div key={shapeId}>
                <dt>{shapeId}</dt>
                <dd>{shapeDefinitionText(definition)}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
      <div
        className={`chart-svg-wrap${needsScroll ? " chart-scroll" : ""}`}
        ref={wrapRef}
        tabIndex={needsScroll ? 0 : undefined}
        role={needsScroll ? "region" : undefined}
        aria-label={needsScroll ? `${chart.title}（可横向滚动查看）` : undefined}
      >
        {needsScroll && !minimal ? (
          <p className="chart-scroll-hint">图表较宽，可横向滚动或用 Tab 聚焦后滚动查看完整热力表。</p>
        ) : null}
        <svg
          ref={svgRef}
          style={{ width: needsScroll ? `${svgWidth}px` : "100%" }}
          viewBox={`0 0 ${svgWidth} ${height}`}
          role="group"
          aria-label={`${chart.title} · ${manifestSummary(manifests?.get(activeImpl ?? ""), activeImpl ?? undefined).name}`}
        >
          <desc>{`chart ${chart.chart_id}; impl ${activeImpl ?? "unknown"}; sources ${chart.source_record_hashes.join(",")}`}</desc>
          {dtypes.map((dtype, column) => (
            <text
              key={dtype}
              x={left + column * cellWidth + (cellWidth - 6) / 2}
              y={22}
              textAnchor="middle"
              className="point-label"
            >
              {dtype}
            </text>
          ))}
          {shapeIds.map((shapeId, row) => (
            <text
              key={shapeId}
              x={left - 8}
              y={top + row * cellHeight + cellHeight / 2 + 4}
              textAnchor="end"
              className="point-label"
            >
              <title>
                {shape_definitions?.[shapeId]
                  ? `${shapeId}: ${shapeDefinitionText(shape_definitions[shapeId])}`
                  : shapeId}
              </title>
              {truncateTextToWidth(shapeId, left - 12, 12)}
            </text>
          ))}
          {cells.map((cell) => {
            const column = dtypes.indexOf(cell.dtype);
            const row = shapeIds.indexOf(cell.shape_id);
            if (column < 0 || row < 0) return null;
            const x = left + column * cellWidth;
            const y = top + row * cellHeight;
            const key = `${cell.shape_id}-${cell.dtype}-${cell.impl_id}`;
            const visual = heatmapCellVisual(cell, max);
            const reason = visual.fullReason;
            return (
              <g
                key={key}
                data-visibility={cell.visibility ?? "public"}
                className={`selectable${selectedKey === key ? " selected" : ""}`}
                role="button"
                tabIndex={0}
                aria-label={`${cell.shape_id} ${cell.dtype} ${cell.status} ${cell.reason ? `原因 ${cell.reason}` : ""} ${formatMs(cell.median_ms)}`}
                aria-pressed={selectedKey === key}
                onClick={() => setSelectedKey(key)}
                onKeyDown={(event) => {
                  if (keySelect(event)) {
                    event.preventDefault();
                    setSelectedKey(key);
                  }
                }}
              >
                <title>
                  {cell.shape_id} / {cell.dtype} · {cell.adapter_version ?? shortHash(cell.impl_id)} ·{" "}
                  {cell.status}
                  {reason ? `: ${reason}` : ""} · 中位 {formatMs(cell.median_ms)} ·{" "}
                  {cell.sample_count} samples · {cell.visibility ?? "public"}
                </title>
                <rect
                  x={x}
                  y={y}
                  width={cellWidth - 6}
                  height={cellHeight - 6}
                  rx={4}
                  className={`cell-rect ${visual.rectClass}`}
                />
                <text
                  x={x + (cellWidth - 6) / 2}
                  y={y + 18}
                  textAnchor="middle"
                  className={visual.textClass}
                >
                  {visual.main}
                </text>
                <text
                  x={x + (cellWidth - 6) / 2}
                  y={y + 33}
                  textAnchor="middle"
                  className={`cell-second ${visual.textClass}`}
                >
                  {visual.second}
                </text>
              </g>
            );
          })}
          {cells.length === 0 ? (
            <text x={svgWidth / 2} y={height / 2} textAnchor="middle" className="empty-svg">
              无 shape/dtype 记录
            </text>
          ) : null}
        </svg>
      </div>
      {selected ? (
        <ChartSelection
          title={`选中单元格：${selected.shape_id} / ${selected.dtype}`}
          items={[
            ["实现", `${selected.adapter_version ?? "—"} · ${shortHash(selected.impl_id)}`],
            ...manifestItems(manifests, selected.impl_id),
            ["状态", `${selected.status}${selected.reason ? ` · ${selected.reason}` : ""}`],
            ["中位延迟", formatMs(selected.median_ms)],
            ["样本数", String(selected.sample_count)],
            [
              "失败率",
              `${(selected.failure_rate.rate * 100).toFixed(1)}%（${selected.failure_rate.failed}/${selected.failure_rate.total}）`,
            ],
            ["可见性", selected.visibility ?? "public"],
          ]}
          sourceHashes={selected.source_record_hashes}
          links={retestLinksFor("heatmap")}
          onSelectRun={onSelectRun}
          testId="heatmap-selection"
          minimal={minimal}
        />
      ) : null}
      {minimal ? null : (
      <p className="note">
        热力图按实现拆分展示（同一 shape × dtype 不混算不同实现）；失败单元格显式标注 failed 与原因并保留在数据表中；配色使用主题 token 与 AA 对比文字，不只靠颜色传递状态。
      </p>
      )}
    </ChartCard>
  );
}

export function LineageChart({
  chart,
  onSelectRun,
  manifests,
  diagnosedRunIds,
  highlightRunId,
  minimal = false,
}: {
  minimal?: boolean;
  chart: ChartSpec<LineageData>;
  onSelectRun?: (runId: string) => void;
  manifests?: Map<string, ImplementationManifest>;
  diagnosedRunIds?: ReadonlySet<string>;
  highlightRunId?: string | null;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { wrapRef, width } = useChartWidth();
  const entries = chart.data.entries;
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const grouped = new Map<string, typeof entries>();
  for (const entry of entries) {
    const key = entry.adapter_version ?? shortHash(entry.impl_id);
    const list = grouped.get(key) ?? [];
    list.push(entry);
    grouped.set(key, list);
  }
  const groups = Array.from(grouped.entries()).map(([key, list]) => {
    const implIds = new Set(list.map((entry) => entry.impl_id));
    const runs = new Set(list.map((entry) => entry.run_id));
    const views = new Set(list.map((entry) => entry.view_id));
    const failed = list.filter((entry) => entry.status !== "succeeded").length;
    const errors = list
      .map((entry) =>
        entry.error_summary
          ? `${entry.error_summary.stage}: ${entry.error_summary.message}`
          : null,
      )
      .filter((value): value is string => Boolean(value));
    const visibility = list.some(
      (entry) => entry.visibility === "private" || entry.visibility === "closed",
    )
      ? "private"
      : "public";
    return {
      key,
      list,
      implIds,
      runs,
      views,
      succeeded: list.length - failed,
      failed,
      errors,
      visibility,
    };
  });
  const rowHeight = 52;
  const height = Math.max(140, groups.length * rowHeight + 18);
  const margin = 8;
  const gap = width < 420 ? 10 : 18;
  const nodeWidth = Math.max(78, (width - margin * 2 - gap * 2) / 3);
  const nodeXs = [
    margin,
    margin + nodeWidth + gap,
    margin + 2 * (nodeWidth + gap),
  ];
  const copy = async (text: string) => {
    const ok = await copyText(text);
    setCopyStatus(ok ? `已复制 ${shortHash(text)}` : "复制失败：剪贴板不可用");
  };

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`lineage-${chart.chart_id.slice(0, 8)}`}
      minimal={minimal}
      onSelectRun={onSelectRun}
      dataTable={
        <ChartTable
          caption={`测量血缘数据 · ${chart.title}（按实现聚合；完整 hash 见下表）`}
          headers={["实现", "run_id", "record_hash", "view_id", "状态", "错误 / 原因", "可见性"]}
          rows={entries.map((entry) => [
            `${entry.adapter_version ?? shortHash(entry.impl_id)} · ${shortHash(entry.impl_id)}`,
            entry.run_id,
            entry.record_hash,
            entry.view_id,
            entry.status,
            entry.error_summary ? `${entry.error_summary.stage}: ${entry.error_summary.message}` : "—",
            entry.visibility,
          ])}
        />
      }
    >
      <div className="chart-svg-wrap" ref={wrapRef}>
        <svg
          ref={svgRef}
          width="100%"
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-label={chart.title}
        >
          <desc>{`chart ${chart.chart_id}; sources ${chart.source_record_hashes.join(",")}`}</desc>
          {groups.map((group, index) => {
            const cy = 28 + index * rowHeight;
            const boxY = cy - 14;
            const textWidth = Math.max(20, nodeWidth - 20);
            const adapterText = truncateTextToWidth(group.key, textWidth, 12);
            const runsText = truncateTextToWidth(
              `${group.runs.size} runs`,
              textWidth,
              12,
            );
            const viewsText = truncateTextToWidth(
              `${group.views.size} views`,
              textWidth,
              12,
            );
            const metaText = truncateTextToWidth(
              `实现 ${group.implIds.size} · 成功 ${group.succeeded} · 失败 ${group.failed}${group.errors.length ? ` · 错误：${group.errors[0]}` : ""}`,
              width - margin * 2 - 4,
              10.5,
            );
            return (
              <g key={group.key} data-visibility={group.visibility}>
                <title>
                  {group.key} · {group.runs.size} runs · {group.views.size} views ·{" "}
                  {group.succeeded} succeeded / {group.failed} failed
                  {group.errors.length ? ` · ${group.errors.join("; ")}` : ""}
                </title>
                <rect
                  x={nodeXs[0]}
                  y={boxY}
                  width={nodeWidth}
                  height={28}
                  rx={5}
                  className="node"
                />
                <text
                  x={nodeXs[0] + 10}
                  y={cy}
                  dominantBaseline="central"
                  className="point-label"
                >
                  {adapterText}
                </text>
                <line
                  x1={nodeXs[0] + nodeWidth}
                  y1={cy}
                  x2={nodeXs[1]}
                  y2={cy}
                  className="edge"
                />
                <rect
                  x={nodeXs[1]}
                  y={boxY}
                  width={nodeWidth}
                  height={28}
                  rx={5}
                  className="node"
                />
                <text
                  x={nodeXs[1] + 10}
                  y={cy}
                  dominantBaseline="central"
                  className="tick"
                >
                  {runsText}
                </text>
                <line
                  x1={nodeXs[1] + nodeWidth}
                  y1={cy}
                  x2={nodeXs[2]}
                  y2={cy}
                  className="edge"
                />
                <rect
                  x={nodeXs[2]}
                  y={boxY}
                  width={nodeWidth}
                  height={28}
                  rx={5}
                  className="node"
                />
                <text
                  x={nodeXs[2] + 10}
                  y={cy}
                  dominantBaseline="central"
                  className="tick"
                >
                  {viewsText}
                </text>
                <text x={margin} y={cy + 27} className="tick">
                  {metaText}
                </text>
              </g>
            );
          })}
          {groups.length === 0 ? (
            <text x={width / 2} y={height / 2} textAnchor="middle" className="empty-svg">
              无测量血缘
            </text>
          ) : null}
        </svg>
      </div>
      {entries.length > 0 ? (
        <div className="lineage-summary" data-testid="lineage-summary">
          <p className="copy-status" role="status" aria-live="polite">
            {copyStatus ?? ""}
          </p>
          {groups.map((group) => {
            const summary = manifestSummary(
              manifests?.get(group.list[0].impl_id),
              group.list[0].impl_id,
            );
            return (
              <details
                key={group.key}
                className="lineage-group"
                data-testid={`lineage-group-${group.key}`}
                open={
                  highlightRunId &&
                  group.list.some((entry) => entry.run_id === highlightRunId)
                    ? true
                    : undefined
                }
              >
                <summary>
                  <strong>{group.key}</strong> · {summary.name} ·{" "}
                  {group.list.length} 条记录（失败 {group.failed}）· 实现{" "}
                  {group.implIds.size}
                </summary>
                <ul>
                  {group.list.map((entry) => (
                    <li
                      key={entry.record_hash}
                      data-visibility={entry.visibility}
                      data-testid={`lineage-entry-${entry.run_id}`}
                      className={[
                        entry.status === "succeeded" ? "" : "failed",
                        highlightRunId === entry.run_id ? "highlighted" : "",
                      ]
                        .filter(Boolean)
                        .join(" ") || undefined}
                    >
                      <div className="lineage-line">
                        <span>
                          {entry.started_at ?? "时间未记录"} · {entry.dtype} /{" "}
                          {entry.shape_id} · {entry.status} · {entry.visibility}
                        </span>
                        <span className="mono hash-chain">
                          {shortHash(entry.impl_id)} → {shortHash(entry.run_id)} → {shortHash(entry.view_id)} · record{" "}
                          {shortHash(entry.record_hash)}
                          <button
                            type="button"
                            className="copy-button"
                            aria-label={`复制 record_hash ${entry.record_hash}`}
                            onClick={() => void copy(entry.record_hash)}
                          >
                            复制 hash
                          </button>
                          {onSelectRun && (!diagnosedRunIds || diagnosedRunIds.has(entry.run_id)) ? (
                            <button
                              type="button"
                              className="link-button"
                              data-testid={`lineage-diagnosis-${entry.run_id}`}
                              onClick={() => onSelectRun(entry.run_id)}
                            >
                              诊断
                            </button>
                          ) : onSelectRun ? (
                            <span
                              className="sub no-diagnosis"
                              data-testid={`lineage-no-diagnosis-${entry.run_id}`}
                            >
                              无诊断
                            </span>
                          ) : null}
                        </span>
                      </div>
                      {entry.error_summary ? (
                        <div className="bad">
                          {entry.error_summary.stage}: {entry.error_summary.message}
                        </div>
                      ) : null}
                      <details className="entry-details" data-testid={`lineage-raw-${entry.run_id}`}>
                        <summary>原始字段</summary>
                        <dl className="build-meta">
                          <div>
                            <dt>run_id</dt>
                            <dd className="mono">{entry.run_id}</dd>
                          </div>
                          <div>
                            <dt>record_hash</dt>
                            <dd className="mono">{entry.record_hash}</dd>
                          </div>
                          <div>
                            <dt>view_id</dt>
                            <dd className="mono">{entry.view_id}</dd>
                          </div>
                          <div>
                            <dt>impl_id</dt>
                            <dd className="mono">{entry.impl_id}</dd>
                          </div>
                          <div>
                            <dt>source_commit</dt>
                            <dd className="mono">{entry.source_commit ?? "—"}</dd>
                          </div>
                          <div>
                            <dt>build_artifact_id</dt>
                            <dd className="mono">{entry.build_artifact_id ?? "—"}</dd>
                          </div>
                          <div>
                            <dt>env_fingerprint_id / code_version</dt>
                            <dd className="mono">
                              {entry.env_fingerprint_id} · {entry.code_version}
                            </dd>
                          </div>
                          <div>
                            <dt>view_source_record_hashes</dt>
                            <dd className="mono">
                              {entry.view_source_record_hashes.join(", ") || "—"}
                            </dd>
                          </div>
                        </dl>
                      </details>
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
        </div>
      ) : null}
      {minimal ? null : (
      <p className="note">
        按实现聚合展示：节点为 实现 → 运行数 → 视图数，明细默认折叠（时间 / dtype / shape / 状态 / hash 链与诊断入口）；从运行记录「查看血缘」或本卡片选中记录可定位并高亮对应条目；仅已有诊断的运行显示「诊断」，其余标注「无诊断」。完整 hash 可复制，原始字段与数据表可展开；view 由来源记录派生，原始记录不可改写。
      </p>
      )}
    </ChartCard>
  );
}

export function StabilityChart({
  chart,
  onSelectRun,
  manifests,
  minimal = false,
}: {
  minimal?: boolean;
  chart: ChartSpec<StabilityData>;
  onSelectRun?: (runId: string) => void;
  manifests?: Map<string, ImplementationManifest>;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { wrapRef, width } = useChartWidth();
  const [selectedPoint, setSelectedPoint] = useState<{
    implId: string;
    session: string;
    medianMs: number;
  } | null>(null);
  const stability = chart.data.stability;
  const sessions = stability.sessions;
  const impls = stability.impls;
  const allMedians = Object.values(stability.session_medians).flatMap((items) =>
    items.map((item) => item.median_ms),
  );
  const max = Math.max(1e-9, ...allMedians) * 1.15;
  const narrow = width < 440;
  const left = narrow ? 52 : 72;
  const right = 20;
  const top = 28;
  const bottom = narrow ? 116 : 104;
  const height = 300;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const x = (index: number) =>
    left +
    (sessions.length <= 1
      ? plotWidth / 2
      : (index / (sessions.length - 1)) * plotWidth);
  const y = (value: number) => top + (1 - value / max) * plotHeight;
  const seriesLabel = (implId: string) => {
    const adapter = chart.data.adapter_versions?.[implId];
    const summary = manifestSummary(manifests?.get(implId), implId);
    return [adapter ?? summary.name, shortHash(implId)].filter(Boolean).join(" · ");
  };
  const rows: ReactNode[][] = [];
  impls.forEach((implId) => {
    (stability.session_medians[implId] ?? []).forEach((point) => {
      rows.push([
        `${chart.data.adapter_versions?.[implId] ?? "—"} · ${shortHash(implId)}`,
        point.session,
        formatMs(point.median_ms),
        chart.data.visibility?.[implId] ?? "public",
      ]);
    });
  });
  const selectedVisibility = selectedPoint
    ? chart.data.visibility?.[selectedPoint.implId] ?? "public"
    : "public";
  const selectedDispersion = selectedPoint
    ? stability.dispersion?.[selectedPoint.implId] ?? null
    : null;
  const selectedCi = selectedPoint
    ? stability.confidence_interval?.[selectedPoint.implId] ?? null
    : null;

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`stability-${chart.chart_id.slice(0, 8)}`}
      minimal={minimal}
      onSelectRun={onSelectRun}
      dataTable={
        <ChartTable
          caption={`稳定性会话中位数 · ${chart.title}（延迟单位 ms；会话时间为真实 started_at）`}
          headers={["实现", "会话时间", "中位延迟 (ms)", "可见性"]}
          rows={rows}
        />
      }
    >
      <div className="chart-legend" data-testid="stability-legend">
        {impls.map((implId, index) => (
          <span key={implId}>
            <i className={`legend-dot series-${index % 8}`} />
            {seriesLabel(implId)}
          </span>
        ))}
      </div>
      <div className="chart-svg-wrap" ref={wrapRef}>
        <svg
          ref={svgRef}
          width="100%"
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-label={chart.title}
        >
          <desc>{`chart ${chart.chart_id}; sources ${chart.source_record_hashes.join(",")}`}</desc>
          <line x1={left} y1={top} x2={left} y2={y(0)} className="axis-line" />
          <line x1={left} y1={y(0)} x2={width - right} y2={y(0)} className="axis-line" />
          {ticks(max, narrow ? 3 : 4).map((tick) => (
            <g key={tick}>
              <line
                x1={left}
                y1={y(tick)}
                x2={width - right}
                y2={y(tick)}
                className="grid-line"
              />
              <line
                x1={left - 4}
                y1={y(tick)}
                x2={left}
                y2={y(tick)}
                className="axis-line"
              />
              <text x={left - 8} y={y(tick) + 4} textAnchor="end" className="tick">
                {tick.toFixed(2)}
              </text>
            </g>
          ))}
          <text
            x={16}
            y={top + plotHeight / 2}
            transform={`rotate(-90 16 ${top + plotHeight / 2})`}
            textAnchor="middle"
            className="axis-label"
          >
            中位延迟 / ms
          </text>
          <text
            x={left + plotWidth / 2}
            y={height - 8}
            textAnchor="middle"
            className="axis-label"
          >
            会话时间
          </text>
          {(() => {
            const approxLabelWidth = 78;
            const labelEvery = Math.max(
              1,
              Math.ceil((sessions.length * approxLabelWidth) / Math.max(plotWidth, 1)),
            );
            const labelIndices: number[] = [];
            for (let i = 0; i < sessions.length; i += labelEvery) {
              labelIndices.push(i);
            }
            const lastIndex = sessions.length - 1;
            if (
              lastIndex >= 0 &&
              labelIndices[labelIndices.length - 1] !== lastIndex
            ) {
              const previous = labelIndices[labelIndices.length - 1];
              if (previous !== undefined && x(lastIndex) - x(previous) < 64) {
                labelIndices.pop();
              }
              labelIndices.push(lastIndex);
            }
            const rotate = narrow || labelEvery > 1;
            const labelY = rotate ? height - (narrow ? 66 : 56) : height - (narrow ? 42 : 30);
            return labelIndices.map((index) => {
              const session = sessions[index];
              const labelX = x(index);
              return (
                <g key={session}>
                  <line
                    x1={labelX}
                    y1={y(0)}
                    x2={labelX}
                    y2={y(0) + 4}
                    className="axis-line"
                  />
                  <text
                    x={labelX}
                    y={labelY}
                    textAnchor={rotate ? "end" : "middle"}
                    transform={rotate ? `rotate(-30 ${labelX} ${labelY})` : undefined}
                    className="tick"
                  >
                    {formatSessionLabel(session)}
                  </text>
                </g>
              );
            });
          })()}
          {impls.map((implId, seriesIndex) => {
            const points = stability.session_medians[implId] ?? [];
            const visibility = chart.data.visibility?.[implId] ?? "public";
            const coords = points.map((point) => ({
              cx: x(sessions.indexOf(point.session)),
              cy: y(point.median_ms),
              session: point.session,
              median_ms: point.median_ms,
            }));
            return (
              <g key={implId} data-visibility={visibility}>
                {coords.length > 1 ? (
                  <polyline
                    points={coords.map((point) => `${point.cx},${point.cy}`).join(" ")}
                    className={`series series-${seriesIndex % 8}`}
                  />
                ) : null}
                {coords.map((point, index) => {
                  const active =
                    selectedPoint?.implId === implId &&
                    selectedPoint?.session === point.session;
                  return (
                    <g
                      key={`${implId}-${index}`}
                      data-testid={`stability-point-${implId}-${point.session}`}
                      className={`selectable${active ? " selected" : ""}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`${seriesLabel(implId)} 会话 ${point.session} 中位 ${formatMs(point.median_ms)} ${visibility}`}
                      aria-pressed={active}
                      onClick={() =>
                        setSelectedPoint({
                          implId,
                          session: point.session,
                          medianMs: point.median_ms,
                        })
                      }
                      onKeyDown={(event) => {
                        if (keySelect(event)) {
                          event.preventDefault();
                          setSelectedPoint({
                            implId,
                            session: point.session,
                            medianMs: point.median_ms,
                          });
                        }
                      }}
                    >
                      <circle
                        cx={point.cx}
                        cy={point.cy}
                        r={active ? 7 : 5}
                        className={`series-point series-${seriesIndex % 8}`}
                      >
                        <title>
                          {seriesLabel(implId)} · 会话 {point.session} · 中位{" "}
                          {formatMs(point.median_ms)} · {visibility}
                        </title>
                      </circle>
                    </g>
                  );
                })}
              </g>
            );
          })}
          {sessions.length === 0 ? (
            <text x={width / 2} y={height / 2} textAnchor="middle" className="empty-svg">
              无 succeeded timing 会话
            </text>
          ) : null}
        </svg>
      </div>
      {selectedPoint ? (
        <ChartSelection
          title={`选中会话点：${seriesLabel(selectedPoint.implId)} @ ${selectedPoint.session}`}
          items={[
            ["adapter / manifest", seriesLabel(selectedPoint.implId)],
            ["manifest 名称", manifestSummary(manifests?.get(selectedPoint.implId), selectedPoint.implId).name],
            ["会话时间", selectedPoint.session],
            ["中位延迟", formatMs(selectedPoint.medianMs)],
            [
              "离散度 IQR / MAD",
              selectedDispersion
                ? `${selectedDispersion.iqr.toFixed(4)} / ${selectedDispersion.mad.toFixed(4)}`
                : "—",
            ],
            [
              "95% CI",
              selectedCi
                ? `[${selectedCi.lower.toFixed(4)}, ${selectedCi.upper.toFixed(4)}] · ${selectedCi.method}`
                : "—",
            ],
            ["可见性", selectedVisibility],
          ]}
          links={retestLinksFor("stability")}
          onSelectRun={onSelectRun}
          testId="stability-selection"
          minimal={minimal}
        />
      ) : null}
      <dl className="metrics">
        <div>
          <dt>会话 / 日期</dt>
          <dd>
            {stability.session_count} / {stability.date_count}
          </dd>
        </div>
        <div>
          <dt>排序反转率</dt>
          <dd>{formatRatio(stability.rank_reversal_rate)}</dd>
        </div>
        <div>
          <dt>Spearman</dt>
          <dd>{formatRatio(stability.spearman)}</dd>
        </div>
        <div>
          <dt>Kendall</dt>
          <dd>{formatRatio(stability.kendall)}</dd>
        </div>
      </dl>
      {stability.status === "insufficient" ? (
        <p className="chart-state" data-testid="stability-state">
          会话中位数只作展示；稳定性结论不足：{stability.reason}
        </p>
      ) : stability.rank_reversal_rate === null ? (
        <p className="chart-state" data-testid="stability-state">
          覆盖达标（{stability.session_count} 会话 / {stability.date_count} 日期），但当前 dtype 没有跨会话重复出现的同一实现，排序指标不可计算（显示 — / null）；不补造数据。
        </p>
      ) : minimal ? null : (
        <p className="note">
          排序与相关性来自多会话；失败实现不进入延迟排名，但保留在失败记录中。横轴为 MM-DD HH:mm 会话时间，纵轴为中位延迟 ms；离散度移至选中详情/对比图。
        </p>
      )}
    </ChartCard>
  );
}

export function RooflineChart({
  chart,
  onSelectRun,
  minimal = false,
}: {
  minimal?: boolean;
  chart: ChartSpec<RooflineData>;
  onSelectRun?: (runId: string) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { wrapRef, width } = useChartWidth();
  const height = 240;
  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`roofline-${chart.chart_id.slice(0, 8)}`}
      minimal={minimal}
      onSelectRun={onSelectRun}
    >
      <div className="chart-svg-wrap" ref={wrapRef}>
        <svg
          ref={svgRef}
          width="100%"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={chart.title}
        >
          <desc>{`chart ${chart.chart_id}; sources ${chart.source_record_hashes.join(",")}`}</desc>
          <rect
            x={16}
            y={20}
            width={Math.max(20, width - 32)}
            height={height - 40}
            rx={8}
            className="placeholder"
          />
          <text x={width / 2} y={height / 2 - 8} textAnchor="middle" className="empty-svg">
            not_available
          </text>
          <text x={width / 2} y={height / 2 + 18} textAnchor="middle" className="tick">
            {truncateTextToWidth(chart.reason ?? "reason 未记录", width - 60, 12)}
          </text>
        </svg>
      </div>
      {minimal ? null : (
      <p className="note" data-testid="roofline-note">
        未获得峰值带宽或 bytes/flops 时只显示 not_available + reason，不编造 SOL。
        缺失条件：① 带来源的 EnvironmentFingerprint.peak_bandwidth（峰值带宽 / 峰值算力）；
        ② 按组件版本化的 bytes 与 FLOPs 公式并纳入 config_hash；③ RunRecord 记录对应字段。
        真实实现留待 L18 数据契约，不在本阶段伪造占位数值。
      </p>
      )}
    </ChartCard>
  );
}

export function ChartRenderer({
  chart,
  onSelectRun,
  manifests,
  diagnosedRunIds,
  highlightLineageRunId,
  minimal = false,
}: {
  chart: ChartSpec<unknown>;
  onSelectRun?: (runId: string) => void;
  manifests?: Map<string, ImplementationManifest>;
  diagnosedRunIds?: ReadonlySet<string>;
  highlightLineageRunId?: string | null;
  minimal?: boolean;
}) {
  switch (chart.chart_type) {
    case "pareto":
      return (
        <ParetoChart
          chart={chart as ChartSpec<ParetoData>}
          onSelectRun={onSelectRun}
          manifests={manifests}
          minimal={minimal}
        />
      );
    case "comparison":
      return (
        <ComparisonChart
          chart={chart as ChartSpec<ComparisonData>}
          onSelectRun={onSelectRun}
          manifests={manifests}
          minimal={minimal}
        />
      );
    case "heatmap":
      return (
        <HeatmapChart
          chart={chart as ChartSpec<HeatmapData>}
          onSelectRun={onSelectRun}
          manifests={manifests}
          minimal={minimal}
        />
      );
    case "lineage":
      return (
        <LineageChart
          chart={chart as ChartSpec<LineageData>}
          onSelectRun={onSelectRun}
          manifests={manifests}
          diagnosedRunIds={diagnosedRunIds}
          highlightRunId={highlightLineageRunId}
          minimal={minimal}
        />
      );
    case "stability":
      return (
        <StabilityChart
          chart={chart as ChartSpec<StabilityData>}
          onSelectRun={onSelectRun}
          manifests={manifests}
          minimal={minimal}
        />
      );
    case "roofline":
      return (
        <RooflineChart
          chart={chart as ChartSpec<RooflineData>}
          onSelectRun={onSelectRun}
          minimal={minimal}
        />
      );
    default:
      return null;
  }
}
