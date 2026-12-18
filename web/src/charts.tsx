import { useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";

import {
  clampText,
  estimateTextWidth,
  formatSessionLabel,
  heatmapCellVisual,
  layoutPointLabels,
  truncateTextToWidth,
} from "./chartUtils";
import { CHART_TYPE_LABELS } from "./constants";
import { downloadSvg } from "./export";
import {
  formatCi,
  formatMs,
  formatRatio,
  formatWatermark,
  shortHash,
} from "./format";
import type {
  ChartSpec,
  ComparisonData,
  FailurePoint,
  HeatmapData,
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

function ChartSelection({
  title,
  items,
  sourceHashes,
  links,
  onSelectRun,
  runId,
  testId,
}: {
  title: string;
  items: Array<[string, string]>;
  sourceHashes?: string[];
  links: Array<[string, string]>;
  onSelectRun?: (runId: string) => void;
  runId?: string;
  testId: string;
}) {
  return (
    <div className="chart-selection" data-testid={testId}>
      <strong>{title}</strong>
      <dl className="selection-grid">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {sourceHashes && sourceHashes.length > 0 ? (
        <p className="sub mono">来源记录：{sourceHashes.map(shortHash).join(", ")}</p>
      ) : null}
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
};

function ChartCard({
  chart,
  svgRef,
  exportName,
  children,
  dataTable,
  onSelectRun,
}: ChartCardProps) {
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
          <p className="question">{chart.question}</p>
        </div>
        <span className={`badge ${chart.status}`}>{chart.status}</span>
      </header>
      <p className="watermark" data-testid="chart-watermark">
        {formatWatermark(chart.watermark)}
      </p>
      {chart.status !== "available" ? (
        <p className="chart-state" data-testid="chart-state">
          {chart.status}: {chart.reason}
        </p>
      ) : null}
      <div className="chart-body">{children}</div>
      {dataTable ? (
        <details className="chart-data-table" data-testid={`chart-table-${chart.chart_type}`}>
          <summary>查看数据表（可访问文本替代）</summary>
          {dataTable}
        </details>
      ) : null}
      <FailureList points={chart.failure_points} onSelectRun={onSelectRun} />
      <footer>
        <button
          type="button"
          data-testid="export-svg"
          onClick={() => {
            if (svgRef.current) {
              downloadSvg(svgRef.current, `${exportName}.svg`, {
                publicOnly: true,
              });
            }
          }}
        >
          导出 SVG（公开）
        </button>
        <span className="note">导出会过滤 private / closed 实现，并内嵌样式</span>
      </footer>
    </article>
  );
}

export function ParetoChart({
  chart,
  onSelectRun,
}: {
  chart: ChartSpec<ParetoData>;
  onSelectRun?: (runId: string) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { wrapRef, width } = useChartWidth();
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
  const x = (value: number) => left + (value / max) * plotWidth;
  const y = (value: number) => top + (1 - value) * plotHeight;
  const pointLabels = layoutPointLabels(
    points.map((point) => ({
      id: point.impl_id,
      x: x(point.median_ms),
      y: y(point.correctness === "passed" ? 1 : 0),
      text: point.adapter_version ?? shortHash(point.impl_id),
    })),
    { left, right: width - right, top, bottom: top + plotHeight },
  );
  const labelById = new Map(pointLabels.map((label) => [label.id, label]));

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`pareto-${chart.chart_id.slice(0, 8)}`}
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
        <span><i className="legend-dot point-good" />通过正确性</span>
        <span><i className="legend-dot point-bad" />未通过</span>
        <span>点击圆点查看记录与失败率</span>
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
          {ticks(max, width < 420 ? 3 : 4).map((tick) => (
            <g key={tick}>
              <line
                x1={x(tick)}
                y1={y(0)}
                x2={x(tick)}
                y2={y(0) + 4}
                className="axis-line"
              />
              <text x={x(tick)} y={height - 26} textAnchor="middle" className="tick">
                {tick.toFixed(2)}
              </text>
            </g>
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
            中位延迟 / ms（轴从 0 开始）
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
          {points.map((point) => {
            const label = labelById.get(point.impl_id);
            const cx = x(point.median_ms);
            const cy = y(point.correctness === "passed" ? 1 : 0);
            return (
              <g
                key={point.impl_id}
                data-visibility={point.visibility}
                className={`selectable${selectedId === point.impl_id ? " selected" : ""}`}
                role="button"
                tabIndex={0}
                aria-label={`${point.adapter_version ?? shortHash(point.impl_id)} 中位延迟 ${formatMs(point.median_ms)}`}
                aria-pressed={selectedId === point.impl_id}
                onClick={() => setSelectedId(point.impl_id)}
                onKeyDown={(event) => {
                  if (keySelect(event)) {
                    event.preventDefault();
                    setSelectedId(point.impl_id);
                  }
                }}
              >
                <title>
                  {point.adapter_version ?? shortHash(point.impl_id)} · 中位{" "}
                  {formatMs(point.median_ms)} · 正确性 {point.correctness} · 失败率{" "}
                  {(point.failure_rate.rate * 100).toFixed(1)}% · {point.visibility}
                </title>
                <circle
                  cx={cx}
                  cy={cy}
                  r={selectedId === point.impl_id ? 10 : 8}
                  className={point.correctness === "passed" ? "point-good" : "point-bad"}
                />
                {label ? (
                  <text
                    x={label.x}
                    y={label.y}
                    textAnchor={label.anchor}
                    className="point-label"
                  >
                    {label.text}
                  </text>
                ) : null}
              </g>
            );
          })}
          {points.length === 0 ? (
            <text x={width / 2} y={height / 2} textAnchor="middle" className="empty-svg">
              无可比延迟点
            </text>
          ) : null}
        </svg>
      </div>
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
          ]}
          sourceHashes={selected.source_record_hashes}
          links={retestLinksFor("pareto")}
          onSelectRun={onSelectRun}
          testId="pareto-selection"
        />
      ) : null}
      <p className="note">
        只画通过正确性门禁的实现；失败记录在卡片底部保留，不进入延迟比较。坐标轴从 0 开始，标签自动避让边缘。
      </p>
    </ChartCard>
  );
}

export function ComparisonChart({
  chart,
  onSelectRun,
}: {
  chart: ChartSpec<ComparisonData>;
  onSelectRun?: (runId: string) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { wrapRef, width } = useChartWidth();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const series = chart.data.series;
  const selected = series.find((item) => item.impl_id === selectedId) ?? null;
  const narrow = width < 480;
  const left = narrow ? Math.max(84, Math.min(116, width * 0.34)) : 150;
  const right = narrow ? 12 : 112;
  const rowHeight = narrow ? 56 : 48;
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
      onSelectRun={onSelectRun}
      dataTable={
        <ChartTable
          caption={`逐实现对比数据 · ${chart.title}`}
          headers={["实现", "中位延迟", "95% CI", "IQR / MAD", "状态", "样本 / 轮数", "可见性", "impl_id"]}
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
            const ciText = formatCi(item.confidence_interval);
            const barLabel = formatMs(median);
            const barLabelX =
              median === null
                ? left + 6
                : x(median) + 6 + estimateTextWidth(barLabel) > width - right - 2
                  ? Math.max(left + 4, x(median) - 6)
                  : x(median) + 6;
            const barLabelAnchor =
              median !== null && x(median) + 6 + estimateTextWidth(barLabel) > width - right - 2
                ? "end"
                : "start";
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
                <text x={12} y={top + 12} className="point-label">
                  {displayLabel}
                </text>
                <text x={12} y={top + 26} className="tick">
                  {shortHash(item.impl_id)}
                </text>
                {median !== null ? (
                  <>
                    <rect
                      x={left}
                      y={barY}
                      width={Math.max(1, x(median) - left)}
                      height={narrow ? 16 : 20}
                      className="bar"
                    />
                    <text
                      x={barLabelX}
                      y={barY + (narrow ? 12 : 15)}
                      textAnchor={barLabelAnchor}
                      className="point-label bar-label"
                    >
                      {barLabel}
                    </text>
                    {item.confidence_interval ? (
                      <g className="error-bar">
                        <line
                          x1={x(item.confidence_interval.lower)}
                          y1={barY + 8}
                          x2={x(item.confidence_interval.upper)}
                          y2={barY + 8}
                        />
                        <line
                          x1={x(item.confidence_interval.lower)}
                          y1={barY + 3}
                          x2={x(item.confidence_interval.lower)}
                          y2={barY + 13}
                        />
                        <line
                          x1={x(item.confidence_interval.upper)}
                          y1={barY + 3}
                          x2={x(item.confidence_interval.upper)}
                          y2={barY + 13}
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
          ]}
          sourceHashes={selected.source_record_hashes}
          links={retestLinksFor("comparison")}
          onSelectRun={onSelectRun}
          testId="comparison-selection"
        />
      ) : null}
      <p className="note">
        误差棒为 95% CI；条形从 0 起，不截断坐标轴。缺失 CI 时留空，不用估算补齐。长名称会截断并在详情/数据表保留完整值。
      </p>
    </ChartCard>
  );
}

export function HeatmapChart({
  chart,
  onSelectRun,
}: {
  chart: ChartSpec<HeatmapData>;
  onSelectRun?: (runId: string) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { wrapRef, width } = useChartWidth();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const { shape_ids: shapeIds, dtypes, cells } = chart.data;
  const selected = cells.find(
    (cell) => `${cell.shape_id}-${cell.dtype}` === selectedKey,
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

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`heatmap-${chart.chart_id.slice(0, 8)}`}
      onSelectRun={onSelectRun}
      dataTable={
        <ChartTable
          caption={`shape × dtype 热力数据 · ${chart.title}`}
          headers={["shape", "dtype", "状态", "失败 / 状态原因", "中位延迟", "样本数", "实现", "可见性"]}
          rows={cells.map((cell) => [
            cell.shape_id,
            cell.dtype,
            cell.status,
            cell.reason ?? "—",
            formatMs(cell.median_ms),
            cell.sample_count,
            cell.impl_ids.map(shortHash).join(", ") || "—",
            cell.visibility ?? "public",
          ])}
        />
      }
    >
      <div
        className={`chart-svg-wrap${needsScroll ? " chart-scroll" : ""}`}
        ref={wrapRef}
        tabIndex={needsScroll ? 0 : undefined}
        role={needsScroll ? "region" : undefined}
        aria-label={needsScroll ? `${chart.title}（可横向滚动查看）` : undefined}
      >
        {needsScroll ? (
          <p className="chart-scroll-hint">图表较宽，可横向滚动或用 Tab 聚焦后滚动查看完整热力表。</p>
        ) : null}
        <svg
          ref={svgRef}
          style={{ width: needsScroll ? `${svgWidth}px` : "100%" }}
          viewBox={`0 0 ${svgWidth} ${height}`}
          role="group"
          aria-label={chart.title}
        >
          <desc>{`chart ${chart.chart_id}; sources ${chart.source_record_hashes.join(",")}`}</desc>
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
              <title>{shapeId}</title>
              {truncateTextToWidth(shapeId, left - 12, 12)}
            </text>
          ))}
          {cells.map((cell) => {
            const column = dtypes.indexOf(cell.dtype);
            const row = shapeIds.indexOf(cell.shape_id);
            if (column < 0 || row < 0) return null;
            const x = left + column * cellWidth;
            const y = top + row * cellHeight;
            const key = `${cell.shape_id}-${cell.dtype}`;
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
                  {cell.shape_id} / {cell.dtype} · {cell.status}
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
            ["状态", `${selected.status}${selected.reason ? ` · ${selected.reason}` : ""}`],
            ["中位延迟", formatMs(selected.median_ms)],
            ["样本数", String(selected.sample_count)],
            ["实现", selected.impl_ids.map(shortHash).join(", ") || "—"],
            ["可见性", selected.visibility ?? "public"],
          ]}
          sourceHashes={selected.source_record_hashes}
          links={retestLinksFor("heatmap")}
          onSelectRun={onSelectRun}
          testId="heatmap-selection"
        />
      ) : null}
      <p className="note">
        失败单元格显式标注 failed 与原因并保留在数据表中；配色使用主题 token 与 AA 对比文字，不只靠颜色传递状态。点击单元格查看实现与来源记录。
      </p>
    </ChartCard>
  );
}

export function LineageChart({
  chart,
  onSelectRun,
}: {
  chart: ChartSpec<LineageData>;
  onSelectRun?: (runId: string) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { wrapRef, width } = useChartWidth();
  const entries = chart.data.entries;
  const rowHeight = 62;
  const height = Math.max(170, entries.length * rowHeight + 44);
  const margin = 8;
  const gap = width < 420 ? 10 : 18;
  const nodeWidth = Math.max(78, (width - margin * 2 - gap * 2) / 3);
  const nodeXs = [
    margin,
    margin + nodeWidth + gap,
    margin + 2 * (nodeWidth + gap),
  ];

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`lineage-${chart.chart_id.slice(0, 8)}`}
      onSelectRun={onSelectRun}
      dataTable={
        <ChartTable
          caption={`测量血缘数据 · ${chart.title}`}
          headers={["实现", "run_id", "record_hash", "view_id", "状态", "错误 / 原因", "可见性"]}
          rows={entries.map((entry) => [
            entry.adapter_version ?? shortHash(entry.impl_id),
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
          {entries.map((entry, index) => {
            const y = 30 + index * rowHeight;
            const implLabel = truncateTextToWidth(
              entry.adapter_version ?? shortHash(entry.impl_id),
              nodeWidth - 14,
              12,
            );
            const errorText = entry.error_summary
              ? truncateTextToWidth(
                  `错误：${entry.error_summary.message}`,
                  width - margin * 2,
                  11,
                )
              : "";
            return (
              <g key={entry.record_hash} data-visibility={entry.visibility}>
                <title>
                  {entry.adapter_version ?? shortHash(entry.impl_id)} · run{" "}
                  {shortHash(entry.run_id)} · {entry.status} · {entry.visibility}
                  {entry.error_summary ? ` · ${entry.error_summary.message}` : ""}
                </title>
                <rect
                  x={nodeXs[0]}
                  y={y - 16}
                  width={nodeWidth}
                  height={30}
                  rx={4}
                  className="node"
                />
                <text x={nodeXs[0] + 8} y={y + 4} className="point-label">
                  {implLabel}
                </text>
                <line
                  x1={nodeXs[0] + nodeWidth}
                  y1={y - 1}
                  x2={nodeXs[1]}
                  y2={y - 1}
                  className="edge"
                />
                <rect
                  x={nodeXs[1]}
                  y={y - 16}
                  width={nodeWidth}
                  height={30}
                  rx={4}
                  className="node"
                />
                <text x={nodeXs[1] + 8} y={y + 4} className="tick">
                  run {shortHash(entry.run_id)}
                </text>
                <line
                  x1={nodeXs[1] + nodeWidth}
                  y1={y - 1}
                  x2={nodeXs[2]}
                  y2={y - 1}
                  className="edge"
                />
                <rect
                  x={nodeXs[2]}
                  y={y - 16}
                  width={nodeWidth}
                  height={30}
                  rx={4}
                  className="node"
                />
                <text x={nodeXs[2] + 8} y={y + 4} className="tick">
                  view {shortHash(entry.view_id)}
                </text>
                <text x={margin} y={y + 26} className="tick">
                  {truncateTextToWidth(
                    `record ${shortHash(entry.record_hash)} · ${entry.status}`,
                    errorText ? Math.min(width - margin * 2, width * 0.45) : width - margin * 2,
                    12,
                  )}
                </text>
                {errorText ? (
                  <text x={margin} y={y + 42} className="tick">
                    {errorText}
                  </text>
                ) : null}
              </g>
            );
          })}
          {entries.length === 0 ? (
            <text x={width / 2} y={height / 2} textAnchor="middle" className="empty-svg">
              无测量血缘
            </text>
          ) : null}
        </svg>
      </div>
      {onSelectRun && entries.length > 0 ? (
        <div className="lineage-actions">
          {entries.map((entry) => (
            <button
              key={`diagnosis-${entry.run_id}`}
              type="button"
              className="link-button"
              data-testid={`lineage-diagnosis-${entry.run_id}`}
              onClick={() => onSelectRun(entry.run_id)}
            >
              诊断 run {shortHash(entry.run_id)}
            </button>
          ))}
        </div>
      ) : null}
      <p className="note">
        每个点可回到 run_id / record_hash；view 由来源记录派生，原始记录不可改写。长文本自动截断，完整内容见数据表与 tooltip。
      </p>
    </ChartCard>
  );
}

export function StabilityChart({
  chart,
  onSelectRun,
}: {
  chart: ChartSpec<StabilityData>;
  onSelectRun?: (runId: string) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { wrapRef, width } = useChartWidth();
  const stability = chart.data.stability;
  const sessions = stability.sessions;
  const impls = stability.impls;
  const allMedians = Object.values(stability.session_medians).flatMap((items) =>
    items.map((item) => item.median_ms),
  );
  const max = Math.max(1e-9, ...allMedians) * 1.15;
  const narrow = width < 440;
  const left = narrow ? 48 : 66;
  const right = 20;
  const top = 28;
  const bottom = narrow ? 68 : 54;
  const height = 290;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const x = (index: number) =>
    left +
    (sessions.length <= 1
      ? plotWidth / 2
      : (index / (sessions.length - 1)) * plotWidth);
  const y = (value: number) => top + (1 - value / max) * plotHeight;
  const rows: ReactNode[][] = [];
  impls.forEach((implId) => {
    (stability.session_medians[implId] ?? []).forEach((point) => {
      rows.push([
        shortHash(implId),
        point.session,
        formatMs(point.median_ms),
        chart.data.visibility?.[implId] ?? "public",
      ]);
    });
  });

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`stability-${chart.chart_id.slice(0, 8)}`}
      onSelectRun={onSelectRun}
      dataTable={
        <ChartTable
          caption={`稳定性会话中位数 · ${chart.title}`}
          headers={["实现", "会话", "中位延迟", "可见性"]}
          rows={rows}
        />
      }
    >
      <div className="chart-legend" data-testid="stability-legend">
        {impls.map((implId, index) => (
          <span key={implId}>
            <i className={`legend-dot series-${index % 5}`} />
            {shortHash(implId)}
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
          {sessions.map((session, index) => {
            const isFirst = index === 0;
            const isLast = index === sessions.length - 1 && sessions.length > 1;
            const labelX = isFirst ? left : isLast ? width - right : x(index);
            const anchor = isFirst ? "start" : isLast ? "end" : "middle";
            return (
              <text
                key={session}
                x={labelX}
                y={height - (narrow ? 40 : 30)}
                textAnchor={anchor}
                transform={narrow ? `rotate(-28 ${labelX} ${height - 40})` : undefined}
                className="tick"
              >
                {formatSessionLabel(session)}
              </text>
            );
          })}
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
                    className={`series series-${seriesIndex % 5}`}
                  />
                ) : null}
                {coords.map((point, index) => (
                  <circle
                    key={`${implId}-${index}`}
                    cx={point.cx}
                    cy={point.cy}
                    r={5}
                    className={`series-point series-${seriesIndex % 5}`}
                  >
                    <title>
                      {shortHash(implId)} · 会话 {point.session} · 中位{" "}
                      {formatMs(point.median_ms)} · {visibility}
                    </title>
                  </circle>
                ))}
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
        <p className="chart-state">
          会话中位数只作展示；稳定性结论不足：{stability.reason}
        </p>
      ) : (
        <p className="note">
          排序与相关性来自多会话；失败实现不进入延迟排名，但保留在失败记录中。横轴为 MM-DD HH:mm 会话时间。
        </p>
      )}
    </ChartCard>
  );
}

export function RooflineChart({
  chart,
  onSelectRun,
}: {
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
      <p className="note">
        未获得峰值带宽或 bytes/flops 时只显示 not_available + reason，不编造 SOL。
        补齐条件：EnvironmentFingerprint.peak_bandwidth（含来源）与按组件版本化 bytes/flops 公式进入 config_hash。
      </p>
    </ChartCard>
  );
}

export function ChartRenderer({
  chart,
  onSelectRun,
}: {
  chart: ChartSpec<unknown>;
  onSelectRun?: (runId: string) => void;
}) {
  switch (chart.chart_type) {
    case "pareto":
      return (
        <ParetoChart
          chart={chart as ChartSpec<ParetoData>}
          onSelectRun={onSelectRun}
        />
      );
    case "comparison":
      return (
        <ComparisonChart
          chart={chart as ChartSpec<ComparisonData>}
          onSelectRun={onSelectRun}
        />
      );
    case "heatmap":
      return (
        <HeatmapChart
          chart={chart as ChartSpec<HeatmapData>}
          onSelectRun={onSelectRun}
        />
      );
    case "lineage":
      return (
        <LineageChart
          chart={chart as ChartSpec<LineageData>}
          onSelectRun={onSelectRun}
        />
      );
    case "stability":
      return (
        <StabilityChart
          chart={chart as ChartSpec<StabilityData>}
          onSelectRun={onSelectRun}
        />
      );
    case "roofline":
      return <RooflineChart chart={chart as ChartSpec<RooflineData>} onSelectRun={onSelectRun} />;
    default:
      return null;
  }
}
