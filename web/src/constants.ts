export const COMPONENT_LABELS: Record<string, string> = {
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

export const COMPONENT_ORDER = [
  "attention",
  "gemm",
  "activation",
  "norm",
  "rope",
  "fused_gemm",
  "sampling",
  "sampling_v2",
  "kv_cache",
  "quantization",
  "moe",
  "communication",
  "multi_gpu",
];

export const CHART_TYPE_LABELS: Record<string, string> = {
  pareto: "速度 × 正确性 Pareto",
  comparison: "逐实现对比",
  heatmap: "shape × dtype 热力",
  stability: "趋势稳定性",
  lineage: "测量血缘",
  roofline: "Roofline / SOL",
};

export const SIMPLE_CHART_TYPE_LABELS: Record<string, string> = {
  pareto: "Pareto 前沿 · 速度与正确性",
  comparison: "实现对比 · 延迟分布",
  heatmap: "Shape × Dtype 热力图",
  stability: "趋势稳定性",
  roofline: "Roofline 性能上限",
};

export function componentLabel(component: string): string {
  return COMPONENT_LABELS[component] ?? component;
}
