import { componentLabel } from "./constants";
import { shortHash } from "./format";
import type { CoverageComponent, CoverageData } from "./types";

function statusLabel(item: CoverageComponent): string {
  if (item.covered) return "已覆盖";
  if (item.failed > 0) return "仅失败";
  return "未运行";
}

function statusClass(item: CoverageComponent): string {
  return item.covered ? "covered" : item.failed > 0 ? "failed_only" : "not_run";
}

export default function CoverageMap({
  coverage,
  selectedComponent,
  onSelect,
  loading,
  error,
  onRetry,
}: {
  coverage: CoverageData | null;
  selectedComponent: string;
  onSelect: (component: string) => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}) {
  const components = coverage?.components ?? [];
  return (
    <section
      className="panel coverage-panel compact-coverage"
      data-testid="coverage-panel"
      aria-busy={Boolean(loading)}
    >
      <div className="section-head">
        <div>
          <h2>组件覆盖</h2>
          <p className="note">
            覆盖状态来自可见 timing 记录：已覆盖 / 仅失败 / 未运行；点击任一组件切换图表与记录并定位到图表区。
          </p>
        </div>
        {coverage ? (
          <span className="section-chip" data-testid="coverage-summary">
            {coverage.covered_count} / {coverage.component_count} 组件已覆盖 · {coverage.impl_count} 实现
          </span>
        ) : (
          <span className="section-chip">
            {loading ? "读取中…" : "覆盖数据未加载"}
          </span>
        )}
      </div>
      {error ? (
        <div className="banner error" role="alert" data-testid="coverage-error">
          读取覆盖数据失败：{error}{" "}
          {onRetry ? (
            <button type="button" className="link-button" data-testid="retry-coverage" onClick={onRetry}>
              重试
            </button>
          ) : null}
        </div>
      ) : loading ? (
        <p
          className="loading-state"
          role="status"
          aria-live="polite"
          aria-busy="true"
          data-testid="coverage-loading"
        >
          正在读取组件覆盖…
        </p>
      ) : components.length === 0 ? (
        <p className="empty" data-testid="coverage-empty">
          暂无组件覆盖数据：先运行 warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs 并启动 serve。
        </p>
      ) : (
        <>
          <p className="strip-hint">左右滑动查看更多组件；点击任一组件切换并定位到图表区。</p>
          <div className="coverage-strip" role="group" aria-label="切换组件">
            {components.map((item) => {
              const status = statusClass(item);
              const selected = item.component === selectedComponent;
              return (
                <button
                  key={item.component}
                  type="button"
                  className={`coverage-chip ${status}${selected ? " selected" : ""}`}
                  data-testid={`coverage-${item.component}`}
                  data-component={item.component}
                  aria-pressed={selected}
                  onClick={() => onSelect(item.component)}
                  title={`查看 ${componentLabel(item.component)} 的图表与记录`}
                >
                  <span className={`chip-dot ${status}`} aria-hidden />
                  <strong>{componentLabel(item.component)}</strong>
                  <span className="coverage-chip-meta">
                    {statusLabel(item)} · {item.impl_count}
                  </span>
                </button>
              );
            })}
          </div>
          <details className="coverage-details" data-testid="coverage-details">
            <summary>
              查看覆盖详情（实现 / dtype / shape · {coverage?.covered_count ?? 0} / {coverage?.component_count ?? 0} 已覆盖）
            </summary>
            <div className="coverage-grid">
              {components.map((item) => {
                const status = statusClass(item);
                return (
                  <div
                    key={item.component}
                    className={`coverage-card ${status}`}
                    data-testid={`coverage-detail-${item.component}`}
                  >
                    <div className="coverage-card-head">
                      <strong>{componentLabel(item.component)}</strong>
                      <span className={`coverage-status ${status}`}>{statusLabel(item)}</span>
                    </div>
                    <span className="coverage-counts">
                      {item.impl_count} 实现 · {item.succeeded} 成功 · {item.failed} 失败
                    </span>
                    <span className="coverage-impls">
                      {item.impls.length === 0 ? (
                        <span className="sub">暂无 timing 记录</span>
                      ) : (
                        item.impls.map((impl) => (
                          <span
                            key={impl.impl_id}
                            className={`impl-chip ${impl.status} ${impl.visibility}`}
                            data-visibility={impl.visibility}
                            title={`${impl.adapter_version ?? shortHash(impl.impl_id)} · ${impl.visibility} · dtype ${impl.dtypes.join("/") || "—"} · shape ${impl.shapes.join("/") || "—"}`}
                          >
                            <span className="chip-dot" aria-hidden />
                            <span>{impl.adapter_version ?? "unknown-adapter"}</span>
                            <span className="chip-version">{shortHash(impl.impl_id)}</span>
                          </span>
                        ))
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </details>
        </>
      )}
    </section>
  );
}
