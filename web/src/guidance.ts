export type RuleGuide = {
  label: string;
  rule: string;
  what: string;
  counters: string[];
  next: string;
  retest: string;
  retestCharts: string[];
};

export const RULE_GUIDES: Record<string, RuleGuide> = {
  kernel_time_share: {
    label: "Kernel 时间占比",
    rule: "kernel_time_share < 0.95 时命中",
    what: "窗口内有较多时间不在目标 kernel 上，可能被主机同步、启动间隙或其它算子分摊。",
    counters: [
      "nsys cuda_gpu_kern_sum / timeline 捕获区间",
      "CUDA events 计时窗口与 kernel 总时长",
      "host 侧同步、拷贝与输入生成耗时",
    ],
    next: "先确认计时窗口只覆盖目标调用；若确为 kernel 占比低，减少 host 侧间隙并检查是否引入了额外算子。",
    retest: "复测逐实现对比与稳定性图，确认延迟中位数下降且排序稳定。",
    retestCharts: ["comparison", "stability"],
  },
  launch_overhead: {
    label: "启动 / 其它开销",
    rule: "launch_overhead_ms_per_iteration > 0.005 ms 时命中",
    what: "每次迭代的启动或其它非 kernel 开销超过阈值，短 kernel 会被启动开销主导。",
    counters: [
      "cuda_events 的 kernel_ms_total / wall window",
      "每次迭代 launch 次数与 kernel 时长",
      "nsys 调用序列与同步点",
    ],
    next: "合并小型 kernel、减少每轮 Python / 主机调度与同步，或增大每次调用工作量后再测。",
    retest: "复测逐实现对比与 Pareto，关注中位数、p95 与失败点。",
    retestCharts: ["comparison", "pareto"],
  },
  sm_throughput: {
    label: "SM 计算吞吐",
    rule: "Compute (SM) Throughput < 60% 时命中",
    what: "计算单元利用率偏低，可能存在并行度不足、指令依赖或被内存访问拖慢。",
    counters: [
      "ncu Compute (SM) Throughput / SpeedOfLight",
      "achieved occupancy、寄存器与 shared memory 占用",
      "warp stall 原因与指令混合",
    ],
    next: "检查 block / warp 粒度、寄存器压力和指令流水；先解决占用率或访存瓶颈，再谈减少指令数。",
    retest: "复测 shape × dtype 热力，确认各 shape 不回归；再看 Pareto 位置变化。",
    retestCharts: ["heatmap", "pareto"],
  },
  memory_throughput: {
    label: "内存吞吐",
    rule: "Memory Throughput < 60% 时命中",
    what: "内存带宽或缓存吞吐偏低，可能存在非合并访问、重复读取或数据局部性不足。",
    counters: [
      "ncu Memory Throughput / DRAM / L1 / L2 指标",
      "全局内存访问合并度与缓存命中率",
      "张量布局、stride 与拷贝次数",
    ],
    next: "检查访存合并、重用与 layout；必要时先做布局转换或分块复用，避免在 kernel 内重复读取。",
    retest: "复测逐实现对比与热力图，确认问题 shape 改善且未牺牲正确性。",
    retestCharts: ["heatmap", "comparison"],
  },
  achieved_occupancy: {
    label: "Achieved Occupancy",
    rule: "Achieved Occupancy < 30% 时命中",
    what: "活跃 warp 比例低，GPU 并行能力没有被填满，常见原因是资源占用过高或网格太小。",
    counters: [
      "ncu Achieved Occupancy / Launch Statistics",
      "Registers per Thread、Shared Memory 与 Block Size",
      "Grid / Block 数量与 SM 数量",
    ],
    next: "降低寄存器 / shared memory 压力或调整 block 大小；小 shape 可考虑增大并行块或专门的小 shape 路径。",
    retest: "复测 shape × dtype 热力图与稳定性图，确认小 shape 不再拖后腿。",
    retestCharts: ["heatmap", "stability"],
  },
};

export function guideFor(ruleId: string): RuleGuide {
  return (
    RULE_GUIDES[ruleId] ?? {
      label: ruleId,
      rule: "未登记规则说明",
      what: "该规则不在当前前端引导表中；请以原始诊断报告与证据引用为准。",
      counters: ["诊断记录 metrics 与 evidence_refs", "对应原始日志 / profile.json"],
      next: "先核对规则证据与捕获窗口，再决定是否修改 kernel。",
      retest: "复测门禁与 timing 记录，保留失败证据。",
      retestCharts: ["comparison", "stability"],
    }
  );
}
