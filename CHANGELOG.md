# 变更记录

> **文件名**：CHANGELOG.md（固定，不带版本号）
> **当前版本**：v0.10 · **对应 tag**：`v0.5.0` · **生成日期**：2026-12-13
> **维护方**：Agent · **上游文档**：设计方案 · 执行手册
> **标注约定**：已定 · 待实测 · 已否决 · `—` 空态
> **本文档唯一回答的问题**：每个 tag 交付了什么

## [0.5.0] - 2026-12-13

阶段 5 GEMM 扩展组件。代码提交 `534fc6b`；验收报告 `docs/记录/验收报告/阶段5-—-2026-12-13.md`。

### Added

- GEMM 组件：5 shape（`gemm_min` / `gemm_odd` / `gemm_base` / `gemm_large` / `gemm_max`）、3 dtype、6 分布；`torch.mm` 参考（禁 TF32）；`gemm_warm_v1` 协议。
- Triton GEMM 适配器（`triton_gemm@1`）与 `recipes/gemm_smoke.json`。
- 组件注册表（`components.py`）与共享输入分布（`distributions.py`）；`run` 按 manifest 组件过滤适配器。
- `/charts?component=...`、`/views` 按 `(component, impl_id, dtype)` 分组；前端组件选择器与按组件过滤的运行表。

### Changed

- GEMM 门禁使用 matrix 容差（`max_abs_diff <= atol + rtol * max|reference|`）；Attention 仍逐元素。
- 参考输出非有限值记 `skipped + reason`（当前仅 `gemm_max / boundary_values` 的 fp16 参考溢出）；`passed` 报告允许带原因的 skipped 用例。

### Data

- 候选 `triton_gemm@1` @ `534fc6b`（Apache-2.0，public）：`candidate_id=9bfa31e5…`，人工闸门 `approved`；构建 `d130187a…`（`artifact_hash=3d27ba0e…`）；`run_id=01a26dec-5903-7d4b-b8bd-2d760b82e90d`、`record_hash=7136e86d…`、500 样本 / 5 轮、中位 `0.062672 ms`、p95 `0.084816 ms`。
- 门禁：matrix 容差；fp32 / bf16 全通过，fp16 仅 `gemm_max / boundary_values` 因参考溢出记 `skipped`。

### Known limits

- 方案 A：候选为本仓库适配器，未经外部检索；外部源构建不支持。缺陷与复查见 `docs/决策台账.md` D17，跟踪项 `docs/状态.md` §8 L9。
- 单会话 smoke 只证明链路，不构成跨会话 / 跨机稳定性。

## [0.4.0] - 2026-12-12

阶段 4 检索更新闭环。代码提交 `f7a8a3a` / 测试 `fc26be9`；验收报告 `docs/记录/验收报告/阶段4-—-2026-12-12.md`。

### Added

- `warp-gauge candidate submit` / `candidate decide`：CandidateCard@1 内容寻址与幂等；GateDecision@1 人工闸门，拒绝写原因，最新决定生效。
- `warp-gauge build`：仅 approved 候选；固定 commit 源码快照、`artifact_hash`、`builder_digest`、临时目录 kernel 验证；失败 / 跳过写原因。
- `warp-gauge run --build-artifact`：只测量构建产物的最终 manifest；`lineage.build_artifact_id` / `source_commit` 回填。
- 只读 `/candidates`、`/builds` 及单项路由，沿用 `include_private` 与 404。
- 前端候选区：来源、许可、固定 commit、闸门状态 / 拒绝原因、构建状态 / 原因、`not_run`。

### Data

- FlashAttention：`b4a674a`（BSD-3-Clause）；py311/cu128 无二进制 wheel，候选被人工拒绝，pip 日志保留。
- 本地 Triton：`fc26be9`（Apache-2.0）；构建 `34d9f5c5…`，`run_id=01a26afc-131d-7b3b-a53a-002f590f5804`、`record_hash=08f95034…`、500 样本 / 5 轮、中位 0.08496 ms。
- 测试：pytest 77 / vitest 11；覆盖率 78% / 64.17%。

### Known limits

- FlashAttention 未接入；源码构建未尝试。
- 构建验证只执行一次 Triton kernel，不等于完整门禁；测量仍走 `run`。
- 仍为单机证据；不声称跨机稳定性或排名。

## [0.3.0] - 2026-12-12

阶段 3 诊断链路。代码/测试提交 `6198f3e`；验收报告 `docs/记录/验收报告/阶段3-—-2026-12-12.md`。

### Added

- `warp-gauge diagnose`：timing 父记录 → timeline / profiling 独立 RunRecord；失败记录保留。
- `cuda_events` timeline 采集（100 样本 / warmup 25）与 `DiagnosticReport@1` / `RuleHit@1` 契约；内容寻址、证据引用与归因文本。
- 规则最小集：`kernel_time_share < 0.95`、`launch_overhead_ms_per_iteration > 0.005 ms`。
- 只读 `/diagnosis`、`/diagnosis/{diag_id}`，支持 `run_id` / `impl_id` / `rule_id` 过滤与可见性。
- 前端诊断区：工具、窗口、规则命中、归因、`not_run` / `not_available`、失败运行与血缘下钻。

### Data

- 真实 `cuda_events` timeline：`run_id=01a26a3b-399a-73e6-be0e-9b9fb42ee99a`；`kernel_time_share=0.893988`、`launch_overhead=0.018165 ms/iteration`，两规则 matched。
- 验收后补装 Nsight Systems `2026.6.1` / Nsight Compute `2025.3.1`；`ncu` 实测 `_attention_fwd`：Duration 122.02 us、Occupancy 8.33%、Registers 255、Dynamic Shared Memory 65.54 KB。

### Known limits

- `nsys` / `ncu` 尚未自动接入 `diagnose`；真实报告解析列入 L8。
- WSL2 的 `ncu` 计数器权限依赖 Windows 宿主设置；安装路径与权限步骤见数据源手册 §3.3。
- profiling 数字只进诊断区，不与 timing 验收表混算；不声称跨机结论。

## [0.2.0] - 2026-12-12

阶段 2 可视化与设计系统 v1。代码提交 `4e49add`；验收报告 `docs/记录/验收报告/阶段2-—-2026-12-11.md`。

### Added

- 阶段 2：`ChartSpec@1` 图表契约与 `/charts` 只读接口；Pareto、逐实现对比、shape×dtype 热力、测量血缘、趋势稳定性、roofline 空态。
- 稳定性派生：会话 / 日期覆盖、排序反转率、Spearman / Kendall、会话 bootstrap CI；覆盖不足时为 `insufficient`。
- React 设计系统 v1 与单图 SVG 导出；公开导出过滤 private / closed。
- jsdom DOM 测试（水印、失败点、空态、导出入口）与 pytest / vitest 覆盖率。

### Data

- 4 个真实会话 × 2 实现 × 500 样本 / 5 轮，覆盖 2 个日期（2026-12-11 ×3、2026-12-12 ×1）；稳定性 `available`（反转率 0、Spearman/Kendall 1.0）。

### Known limits

- 当前仅单机 4 会话 / 2 日期；跨机稳定性未获得。
- roofline 因峰值带宽 / bytes / flops 未获得，保持 `not_available + reason`。
- 浏览器截图未采集；DOM 断言由 jsdom 提供。

- 登记阶段 1 遗留项 L1–L7（`docs/状态.md` §8）与结项审查要求（`docs/执行手册.md` §10）：项目完成前必须逐份分析全部阶段验收报告。

## [0.1.0] - 2026-12-11

阶段 1 Attention 最小端到端。代码提交 `d59fc81`；验收报告 `docs/记录/验收报告/阶段1-—-2026-12-11.md`。

### Added

- `ImplementationManifest` / `RunRecord` / `ViewMetric` 契约、canonical JSON、SHA-256 内容 ID、append-only 记录库与辅助契约校验。
- PyTorch SDPA math 参考与 Triton flash-attention 候选；5 shape × 6 分布 × fp32 / fp16 / bf16 正确性门禁，含 NaN/Inf、确定性与捷径检测。
- `attention_warm_v1` 计时协议：25 warmup + 100 样本 × 5 轮、顺序轮换、CUDA events、原始样本落盘。
- ViewMetric 派生（median / IQR / MAD / bootstrap CI / 可用性状态）与 FastAPI 只读接口（含可见性过滤）。
- `warp-gauge probe` / `run` / `serve` CLI；最小 React / Vite / TS 页面。
- 目标机实测：RTX 5060 Laptop 8GB、PyTorch 2.11.0+cu128、Triton 3.6.0；SDPA 与 Triton 各 500 样本 / 5 轮真实会话。

### Known limits

- 仅单会话，协议冒烟；未做 3 会话 / 2 日期稳定性验收。
- FlashAttention 二进制不可得，显式 `skipped`；未尝试源码编译。
- 前端未做浏览器级 DOM / 截图断言。
- 覆盖率未采集。

### Data

- 实测中位延迟：SDPA 0.1552 ms、Triton 0.0889 ms（`mha_base` / fp32 / normal / 单会话）；只作协议冒烟，不构成跨机排名。
