import { shortHash } from "./format";
import type { CoverageComponent, CoverageData } from "./types";

const COMPONENT_LABELS: Record<string, string> = {
  attention: "Attention",
  gemm: "GEMM",
  activation: "Activation",
  norm: "Norm",
  rope: "RoPE",
  fused_gemm: "Fused GEMM",
  sampling: "Sampling",
  sampling_v2: "Sampling v2",
  kv_cache: "KV Cache",
  quantization: "Quantization",
  moe: "MoE",
  communication: "Communication",
  multi_gpu: "Multi-GPU",
};

function label(component: string): string {
  return COMPONENT_LABELS[component] ?? component;
}

function statusLabel(item: CoverageComponent): string {
  if (item.covered) return "已覆盖";
  if (item.failed > 0) return "仅失败";
  return "未运行";
}

function CoverageCard({
  item,
  selected,
  onSelect,
}: {
  item: CoverageComponent;
  selected: boolean;
  onSelect: (component: string) => void;
}) {
  const status = item.covered ? "covered" : item.failed > 0 ? "failed_only" : "not_run";
  return (
    <button
      type="button"
      className={`coverage-card ${status}${selected ? " selected" : ""}`}
      data-testid={`coverage-${item.component}`}
      data-component={item.component}
      aria-pressed={selected}
      onClick={() => onSelect(item.component)}
      title={`查看 ${label(item.component)} 的图表与记录`}
    >
      <span className="coverage-card-head">
        <strong>{label(item.component)}</strong>
        <span className={`coverage-status ${status}`}>{statusLabel(item)}</span>
      </span>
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
              title={`${impl.adapter_version ?? shortHash(impl.impl_id)} · ${impl.visibility}`}
            >
              <span className="chip-dot" aria-hidden />
              <span>{impl.adapter_version ?? "unknown-adapter"}</span>
              <span className="chip-version">{shortHash(impl.impl_id)}</span>
            </span>
          ))
        )}
      </span>
    </button>
  );
}

export default function CoverageMap({
  coverage,
  selectedComponent,
  onSelect,
}: {
  coverage: CoverageData | null;
  selectedComponent: string;
  onSelect: (component: string) => void;
}) {
  const components = coverage?.components ?? [];
  return (
    <section className="panel coverage-panel" data-testid="coverage-panel">
      <div className="section-head">
        <div>
          <h2>组件覆盖地图</h2>
          <p className="note">
            覆盖状态来自公开可见的 timing 记录：已覆盖 / 仅失败 / 未运行；点击任一组件切换图表与记录。
          </p>
        </div>
        {coverage ? (
          <span className="section-chip" data-testid="coverage-summary">
            {coverage.covered_count} / {coverage.component_count} 组件已覆盖 · {coverage.impl_count} 实现
          </span>
        ) : (
          <span className="section-chip">覆盖数据未加载</span>
        )}
      </div>
      {components.length === 0 ? (
        <p className="empty">暂无组件覆盖数据：先运行 warp-gauge run 并启动 serve。</p>
      ) : (
        <div className="coverage-grid">
          {components.map((item) => (
            <CoverageCard
              key={item.component}
              item={item}
              selected={item.component === selectedComponent}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </section>
  );
}
