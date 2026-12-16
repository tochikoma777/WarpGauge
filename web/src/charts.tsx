import { useRef } from "react";
import type { ReactNode, RefObject } from "react";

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

const WIDTH = 720;
const HEIGHT = 280;
const MARGIN = { top: 24, right: 24, bottom: 48, left: 64 };

function ticks(max: number, count = 4): number[] {
  if (!Number.isFinite(max) || max <= 0) {
    return [0];
  }
  return Array.from({ length: count + 1 }, (_, index) => (max * index) / count);
}

function FailureList({ points }: { points: FailurePoint[] }) {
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
          </li>
        ))}
      </ul>
    </div>
  );
}

type ChartCardProps = {
  chart: ChartSpec<unknown>;
  svgRef: RefObject<SVGSVGElement | null>;
  exportName: string;
  children: ReactNode;
};

function ChartCard({ chart, svgRef, exportName, children }: ChartCardProps) {
  return (
    <article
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
      <FailureList points={chart.failure_points} />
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
        <span className="note">导出会过滤 private / closed 实现</span>
      </footer>
    </article>
  );
}

export function ParetoChart({ chart }: { chart: ChartSpec<ParetoData> }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const points = chart.data.points.filter(
    (point): point is ParetoPoint & { median_ms: number } =>
      point.median_ms !== null,
  );
  const max = Math.max(1e-9, ...points.map((point) => point.median_ms)) * 1.15;
  const plotWidth = WIDTH - MARGIN.left - MARGIN.right;
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const x = (value: number) => MARGIN.left + (value / max) * plotWidth;
  const y = (value: number) => MARGIN.top + (1 - value) * plotHeight;

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`pareto-${chart.chart_id.slice(0, 8)}`}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={chart.title}
      >
        <desc>{`chart ${chart.chart_id}; sources ${chart.source_record_hashes.join(",")}`}</desc>
        <line
          x1={MARGIN.left}
          y1={y(0)}
          x2={WIDTH - MARGIN.right}
          y2={y(0)}
          className="axis-line"
        />
        <line
          x1={MARGIN.left}
          y1={MARGIN.top}
          x2={MARGIN.left}
          y2={y(0)}
          className="axis-line"
        />
        {ticks(max).map((tick) => (
          <g key={tick}>
            <line
              x1={x(tick)}
              y1={y(0)}
              x2={x(tick)}
              y2={y(0) + 4}
              className="axis-line"
            />
            <text x={x(tick)} y={HEIGHT - 24} textAnchor="middle" className="tick">
              {tick.toFixed(2)}
            </text>
          </g>
        ))}
        {[0, 0.5, 1].map((value) => (
          <g key={value}>
            <line
              x1={MARGIN.left - 4}
              y1={y(value)}
              x2={MARGIN.left}
              y2={y(value)}
              className="axis-line"
            />
            <text x={MARGIN.left - 10} y={y(value) + 4} textAnchor="end" className="tick">
              {value.toFixed(1)}
            </text>
          </g>
        ))}
        <text x={WIDTH / 2} y={HEIGHT - 6} textAnchor="middle" className="axis-label">
          中位延迟 / ms（轴从 0 开始）
        </text>
        <text
          x={16}
          y={HEIGHT / 2}
          transform={`rotate(-90 16 ${HEIGHT / 2})`}
          textAnchor="middle"
          className="axis-label"
        >
          正确性
        </text>
        {points.map((point) => (
          <g key={point.impl_id} data-visibility={point.visibility}>
            <circle
              cx={x(point.median_ms)}
              cy={y(point.correctness === "passed" ? 1 : 0)}
              r={8}
              className={point.correctness === "passed" ? "point-good" : "point-bad"}
            />
            <text
              x={x(point.median_ms) + 12}
              y={y(point.correctness === "passed" ? 1 : 0) + 4}
              className="point-label"
            >
              {point.adapter_version ?? shortHash(point.impl_id)}
            </text>
          </g>
        ))}
        {points.length === 0 ? (
          <text x={WIDTH / 2} y={HEIGHT / 2} textAnchor="middle" className="empty-svg">
            无可比延迟点
          </text>
        ) : null}
      </svg>
      <p className="note">
        只画通过正确性门禁的实现；失败记录在卡片底部保留，不进入延迟比较。
      </p>
    </ChartCard>
  );
}

export function ComparisonChart({ chart }: { chart: ChartSpec<ComparisonData> }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const series = chart.data.series;
  const max =
    Math.max(
      1e-9,
      ...series.flatMap((item) => [
        item.median_ms ?? 0,
        item.confidence_interval?.upper ?? 0,
      ]),
    ) * 1.15;
  const rowHeight = 44;
  const height = Math.max(180, series.length * rowHeight + 70);
  const plotWidth = WIDTH - MARGIN.left - 120;
  const x = (value: number) => MARGIN.left + (value / max) * plotWidth;

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`comparison-${chart.chart_id.slice(0, 8)}`}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${WIDTH} ${height}`}
        role="img"
        aria-label={chart.title}
      >
        <desc>{`chart ${chart.chart_id}; sources ${chart.source_record_hashes.join(",")}`}</desc>
        <line
          x1={MARGIN.left}
          y1={16}
          x2={MARGIN.left}
          y2={height - 34}
          className="axis-line"
        />
        {ticks(max).map((tick) => (
          <g key={tick}>
            <line
              x1={x(tick)}
              y1={height - 34}
              x2={x(tick)}
              y2={height - 30}
              className="axis-line"
            />
            <text
              x={x(tick)}
              y={height - 14}
              textAnchor="middle"
              className="tick"
            >
              {tick.toFixed(2)}
            </text>
          </g>
        ))}
        {series.map((item, index) => {
          const top = 24 + index * rowHeight;
          const median = item.median_ms;
          return (
            <g key={item.impl_id} data-visibility={item.visibility}>
              <text x={12} y={top + 12} className="point-label">
                {item.adapter_version ?? shortHash(item.impl_id)}
              </text>
              <text x={12} y={top + 28} className="tick">
                {shortHash(item.impl_id)}
              </text>
              {median !== null ? (
                <>
                  <rect
                    x={MARGIN.left}
                    y={top}
                    width={Math.max(1, x(median) - MARGIN.left)}
                    height={20}
                    className="bar"
                  />
                  <text
                    x={x(median) + 6}
                    y={top + 15}
                    className="point-label"
                  >
                    {formatMs(median)}
                  </text>
                  {item.confidence_interval ? (
                    <g className="error-bar">
                      <line
                        x1={x(item.confidence_interval.lower)}
                        y1={top + 10}
                        x2={x(item.confidence_interval.upper)}
                        y2={top + 10}
                      />
                      <line
                        x1={x(item.confidence_interval.lower)}
                        y1={top + 4}
                        x2={x(item.confidence_interval.lower)}
                        y2={top + 16}
                      />
                      <line
                        x1={x(item.confidence_interval.upper)}
                        y1={top + 4}
                        x2={x(item.confidence_interval.upper)}
                        y2={top + 16}
                      />
                    </g>
                  ) : null}
                  <text x={WIDTH - 112} y={top + 15} className="tick">
                    {formatCi(item.confidence_interval)}
                  </text>
                </>
              ) : (
                <text x={MARGIN.left} y={top + 15} className="bad">
                  {item.status}: {item.reason}
                </text>
              )}
            </g>
          );
        })}
        {series.length === 0 ? (
          <text x={WIDTH / 2} y={height / 2} textAnchor="middle" className="empty-svg">
            无可比实现
          </text>
        ) : null}
      </svg>
      <p className="note">
        误差棒为 95% CI；条形从 0 起，不截断坐标轴。缺失 CI 时留空，不用估算补齐。
      </p>
    </ChartCard>
  );
}

export function HeatmapChart({ chart }: { chart: ChartSpec<HeatmapData> }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const { shape_ids: shapeIds, dtypes, cells } = chart.data;
  const max = Math.max(1e-9, ...cells.map((cell) => cell.median_ms ?? 0));
  const cellWidth = 130;
  const cellHeight = 42;
  const left = 150;
  const top = 54;
  const width = Math.max(WIDTH, left + dtypes.length * cellWidth + 24);
  const height = Math.max(180, top + shapeIds.length * cellHeight + 50);

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`heatmap-${chart.chart_id.slice(0, 8)}`}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={chart.title}
      >
        <desc>{`chart ${chart.chart_id}; sources ${chart.source_record_hashes.join(",")}`}</desc>
        {dtypes.map((dtype, column) => (
          <text
            key={dtype}
            x={left + column * cellWidth + cellWidth / 2}
            y={32}
            textAnchor="middle"
            className="point-label"
          >
            {dtype}
          </text>
        ))}
        {shapeIds.map((shapeId, row) => (
          <text
            key={shapeId}
            x={left - 10}
            y={top + row * cellHeight + cellHeight / 2 + 4}
            textAnchor="end"
            className="point-label"
          >
            {shapeId}
          </text>
        ))}
        {cells.map((cell) => {
          const column = dtypes.indexOf(cell.dtype);
          const row = shapeIds.indexOf(cell.shape_id);
          const x = left + column * cellWidth;
          const y = top + row * cellHeight;
          const ratio =
            cell.median_ms === null ? 0 : Math.min(1, cell.median_ms / max);
          const fill =
            cell.status === "failed"
              ? "#6b2529"
              : cell.median_ms === null
                ? "#26313d"
                : `hsl(${210 - ratio * 110} 65% ${58 - ratio * 18}%)`;
          return (
            <g
              key={`${cell.shape_id}-${cell.dtype}`}
              data-visibility={cell.visibility ?? "public"}
            >
              <rect
                x={x}
                y={y}
                width={cellWidth - 6}
                height={cellHeight - 6}
                rx={4}
                fill={fill}
              >
                <title>
                  {cell.status}
                  {cell.reason ? `: ${cell.reason}` : ""}
                </title>
              </rect>
              <text
                x={x + (cellWidth - 6) / 2}
                y={y + 18}
                textAnchor="middle"
                className="cell-label"
              >
                {cell.median_ms === null ? cell.status : formatMs(cell.median_ms)}
              </text>
              <text
                x={x + (cellWidth - 6) / 2}
                y={y + 32}
                textAnchor="middle"
                className="tick"
              >
                {cell.sample_count} samples
              </text>
            </g>
          );
        })}
        {cells.length === 0 ? (
          <text x={width / 2} y={height / 2} textAnchor="middle" className="empty-svg">
            无 shape/dtype 记录
          </text>
        ) : null}
      </svg>
      <p className="note">
        失败单元格保留并标注原因；不能因为配色或空值隐藏失败。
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
  const entries = chart.data.entries;
  const rowHeight = 52;
  const height = Math.max(180, entries.length * rowHeight + 50);

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`lineage-${chart.chart_id.slice(0, 8)}`}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${WIDTH} ${height}`}
        role="img"
        aria-label={chart.title}
      >
        <desc>{`chart ${chart.chart_id}; sources ${chart.source_record_hashes.join(",")}`}</desc>
        {entries.map((entry, index) => {
          const y = 34 + index * rowHeight;
          return (
            <g key={entry.record_hash} data-visibility={entry.visibility}>
              <rect x={8} y={y - 16} width={180} height={30} rx={4} className="node" />
              <text x={16} y={y + 4} className="point-label">
                {entry.adapter_version ?? shortHash(entry.impl_id)}
              </text>
              <line x1={188} y1={y - 1} x2={260} y2={y - 1} className="edge" />
              <rect x={260} y={y - 16} width={160} height={30} rx={4} className="node" />
              <text x={268} y={y + 4} className="tick">
                run {shortHash(entry.run_id)}
              </text>
              <line x1={420} y1={y - 1} x2={492} y2={y - 1} className="edge" />
              <rect x={492} y={y - 16} width={180} height={30} rx={4} className="node" />
              <text x={500} y={y + 4} className="tick">
                view {shortHash(entry.view_id)}
              </text>
              <text x={8} y={y + 24} className="tick">
                record {shortHash(entry.record_hash)} · {entry.status}
                {entry.error_summary ? ` · ${entry.error_summary.message}` : ""}
              </text>
            </g>
          );
        })}
        {entries.length === 0 ? (
          <text x={WIDTH / 2} y={height / 2} textAnchor="middle" className="empty-svg">
            无测量血缘
          </text>
        ) : null}
      </svg>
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
        每个点可回到 run_id / record_hash；view 由来源记录派生，原始记录不可改写。
      </p>
    </ChartCard>
  );
}

export function StabilityChart({ chart }: { chart: ChartSpec<StabilityData> }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const stability = chart.data.stability;
  const sessions = stability.sessions;
  const impls = stability.impls;
  const allMedians = Object.values(stability.session_medians).flatMap((items) =>
    items.map((item) => item.median_ms),
  );
  const max = Math.max(1e-9, ...allMedians) * 1.15;
  const width = 760;
  const height = 300;
  const left = 70;
  const top = 28;
  const plotWidth = width - left - 40;
  const plotHeight = height - top - 60;
  const x = (index: number) =>
    left + (sessions.length <= 1 ? plotWidth / 2 : (index / (sessions.length - 1)) * plotWidth);
  const y = (value: number) => top + (1 - value / max) * plotHeight;

  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`stability-${chart.chart_id.slice(0, 8)}`}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={chart.title}
      >
        <desc>{`chart ${chart.chart_id}; sources ${chart.source_record_hashes.join(",")}`}</desc>
        <line x1={left} y1={top} x2={left} y2={y(0)} className="axis-line" />
        <line x1={left} y1={y(0)} x2={width - 40} y2={y(0)} className="axis-line" />
        {ticks(max).map((tick) => (
          <g key={tick}>
            <line
              x1={left - 4}
              y1={y(tick)}
              x2={left}
              y2={y(tick)}
              className="axis-line"
            />
            <text x={left - 10} y={y(tick) + 4} textAnchor="end" className="tick">
              {tick.toFixed(2)}
            </text>
          </g>
        ))}
        {sessions.map((session, index) => (
          <text
            key={session}
            x={x(index)}
            y={height - 30}
            textAnchor="middle"
            className="tick"
          >
            {session.slice(5, 16)}
          </text>
        ))}
        {impls.map((implId, seriesIndex) => {
          const points = stability.session_medians[implId] ?? [];
          const visibility = chart.data.visibility?.[implId] ?? "public";
          const coords = points.map((point) => ({
            cx: x(sessions.indexOf(point.session)),
            cy: y(point.median_ms),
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
                />
              ))}
              <text x={width - 34} y={top + seriesIndex * 18 + 4} textAnchor="end" className="tick">
                {shortHash(implId)}
              </text>
            </g>
          );
        })}
        {sessions.length === 0 ? (
          <text x={width / 2} y={height / 2} textAnchor="middle" className="empty-svg">
            无 succeeded timing 会话
          </text>
        ) : null}
      </svg>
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
          排序与相关性来自多会话；失败实现不进入延迟排名，但保留在失败记录中。
        </p>
      )}
    </ChartCard>
  );
}

export function RooflineChart({ chart }: { chart: ChartSpec<RooflineData> }) {
  const svgRef = useRef<SVGSVGElement>(null);
  return (
    <ChartCard
      chart={chart}
      svgRef={svgRef}
      exportName={`roofline-${chart.chart_id.slice(0, 8)}`}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={chart.title}
      >
        <desc>{`chart ${chart.chart_id}; sources ${chart.source_record_hashes.join(",")}`}</desc>
        <rect
          x={24}
          y={24}
          width={WIDTH - 48}
          height={HEIGHT - 48}
          rx={8}
          className="placeholder"
        />
        <text x={WIDTH / 2} y={HEIGHT / 2 - 10} textAnchor="middle" className="empty-svg">
          not_available
        </text>
        <text x={WIDTH / 2} y={HEIGHT / 2 + 18} textAnchor="middle" className="tick">
          {chart.reason}
        </text>
      </svg>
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
      return <ParetoChart chart={chart as ChartSpec<ParetoData>} />;
    case "comparison":
      return <ComparisonChart chart={chart as ChartSpec<ComparisonData>} />;
    case "heatmap":
      return <HeatmapChart chart={chart as ChartSpec<HeatmapData>} />;
    case "lineage":
      return (
        <LineageChart
          chart={chart as ChartSpec<LineageData>}
          onSelectRun={onSelectRun}
        />
      );
    case "stability":
      return <StabilityChart chart={chart as ChartSpec<StabilityData>} />;
    case "roofline":
      return <RooflineChart chart={chart as ChartSpec<RooflineData>} />;
    default:
      return null;
  }
}
