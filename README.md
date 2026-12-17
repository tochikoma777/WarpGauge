# WarpGauge

**A Trustworthy LLM Kernel Lab** — 面向大模型算子的可信实验台。

> **文件名**：README.md（固定，不带版本号）
> **当前版本**：v0.20 · **对应 tag**：`v0.10.0` · **生成日期**：2026-12-17
> **维护方**：Agent · **上游文档**：设计方案 · 执行手册
> **标注约定**：已定 · 待实测 · 已否决 · `—` 空态
> **本文档唯一回答的问题**：人怎么安装、怎么跑、怎么贡献

> **名称声明**：WarpGauge 与 `warpdotdev/Warp`（终端 / agentic 开发环境）及 NVIDIA Warp / `warp-lang`（GPU 仿真与 kernel 框架）**无关联**。本项目是独立的 LLM 算子测量与可视化实验台。

## 亮点

- **正确性先于性能**：参考实现、dtype 分档容差、多分布输入、NaN/Inf、确定性与捷径检测，未过门禁不进性能结论。
- **趋势稳定复现是一等结果**：固定计时协议、执行顺序轮换、跨日复测；输出排序反转率、秩相关、离散度与置信区间。
- **测试与分析分离**：计时运行 / 时间线采样 / 深度剖析三类分列，剖析数字只进诊断区。
- **测量血缘可追**：内容寻址产物 + append-only RunRecord + 完整血缘，点图可下钻到单次测量。
- **图表可复算**：ChartSpec 绑定问句、来源 `record_hash` / `view_id`、可比性分组与水印；失败点保留可见。
- **矢量导出**：单图 SVG 导出，带运行标识；公开导出过滤 private / closed 实现。
- **美且可信的图表**：每图绑定问句、自带测量条件水印；不截断坐标轴、不省略误差棒、不隐藏失败点。

## 当前状态

**阶段 10 UI 门面完善与交互体验收口已收尾（2026-12-17，tag `v0.10.0`，代码/测试提交 `a28c24b` / `1a7fba0`）：真实浏览器审视与修复、L17（Playwright 浏览器级测试 / 10 张截图与视觉回归基线 / 导出下载断言）、只读构建日志 `/builds/{id}/log` 查看/下载（private / closed 过滤）、规则引导复测图与图皮下钻、候选/构建/本地 CUDA 结构化元数据；L17 关闭；L20 登记（负责人 2026-12-17 反馈当前 UI 后期再优化）；阶段 11 L7 结项审查任务卡已建待 `/start`。** 阶段 9 已收尾（2026-12-16，tag `v0.9.0`，代码/测试提交 `f30b9a7` / `db0cf2e` / `9a8954c` / `633f0c2`），含负责人 2026-12-16 指令的 UI 门面强化与本地 CUDA 接入；阶段 8 已收尾（tag `v0.8.0`，代码/测试提交 `405b273` / `71dd1d4`）。 阶段 9 新增本地 CUDA 算子接入：源码模式用隔离 CUDA 12.8 工具链固定编译 PyTorch CUDA 扩展，记录源码树/包含目录 hash、`nvcc` / torch 版本、编译参数、`artifact_hash`、`builder_digest` 与失败日志；二进制模式登记预编译 `.so`（hash / ELF / PyInit / 冒烟校验，标注 `binary_only_weaker`）；候选默认 `private` 且仍须人工 `approved`；首批支持 `attention` / `gemm` / `activation` 调用约定，自写 SiLU / GEMM CUDA 示例与 FlashAttention 固定 commit `49774b31…` forward-only head_dim 64 bf16 受控构建均通过门禁并产生真实 timing RunRecord；FlashAttention fp16 在 `mha_base / large_magnitude` 门禁失败（未放宽容差），最终 manifest 仅声明 `bf16`；L1 在受控范围内关闭，L4 / L11 接受不关闭，L12–L19 按决策台账 D18 记录继续遗留后期开发。UI 门面新增现代化设计系统（深浅色主题、响应式、卡片化布局）、组件覆盖地图（`/coverage`）、诊断规则引导、候选未复现声称值展示、本地 CUDA 构建元数据展示、公开 HTML 可引用报告导出；阶段 10 在此基础上完成 UI 收口、L17、构建日志只读入口与交互深化（tag `v0.10.0`）；L7 结项审查由阶段 11 任务卡执行，审查通过并获负责人确认前不宣布项目完成。阶段 8 的 Nsight 自动接入与采样 v2、阶段 7 的 KV cache / 量化 / MoE、阶段 6 的五组件、L9 外部固定 commit 源构建、cuBLAS / CUTLASS 基线、正确性门禁、append-only RunRecord、ViewMetric / 稳定性派生、ChartSpec 图表、只读 API、React 图表与 SVG 导出、timeline 诊断与候选 / 人工闸门 / 隔离构建链路保持可用。

- 阶段 10 实测（2026-12-17，真实数据浏览器验证）：Playwright 1.52.0 E2E 在 `tmp/stage9-runs/local-data` 与 `tmp/stage8-runs/data` 通过；10 张截图视觉回归基线与 3 个下载证据（真实构建 `build.log`、公开 HTML 报告、公开 SVG）；pytest 190 / vitest 19；真实浏览器发现并修复对比图标签重叠、图例不可见、网格拉伸、移动端图表可读性与 favicon 404。
- 阶段 9 实测（单会话协议冒烟，RTX 5060 Laptop 8GB，均经人工闸门与构建产物测量，500 样本 / 5 轮）：本地 CUDA 源码 SiLU（`examples/local_cuda/silu.cu`，构建 `1d2cf9f8…`，`artifact_hash=b5489f29…`）中位 `0.011664 ms`；同一 `.so` 二进制模式登记（构建 `216ee949…`）中位 `0.037488 ms`；本地 CUDA GEMM 示例（`examples/local_cuda/gemm.cu`，fp32 `gemm_odd`，构建 `168599b0…`）中位 `0.011136 ms`；FlashAttention forward-only bf16（构建 `5ecff6d6…`，`artifact_hash=1de82556…`，manifest 仅 `bf16`）中位 `0.019952 ms`、p95 `0.056371 ms`（`run_id=01a27f22-6ed8-7d32-b2dc-18974fbb75cc`）。FlashAttention fp16 两次受控构建均因 `mha_base / large_magnitude` 最大绝对差 `0.0078125` 未过门禁，未放宽阈值，证据保留于 `tmp/stage9-runs/data/`。
- 阶段 8 实测（单会话协议冒烟，RTX 5060 Laptop 8GB）：采样 v2 `sampling_v2` `triton_sampling_v2@1`（fp32 `sample_v2_mixed`，500 样本 / 5 轮）中位 `0.049888 ms`、p95 `0.072330 ms`；sampling v1 复跑中位 `0.026736 ms` 不回归。诊断真实采集：`nsys 2026.6.1` 100 次 kernel `kernel_time_share=0.8170`、`launch_overhead=0.011857 ms/iteration`；`ncu 2025.3.1` `_attention_fwd` `duration_ms=0.122624`、Compute 14.55%、Memory 25.24%、Occupancy 8.33%。
- L1 FlashAttention（2026-12-16，阶段 9 受控范围内关闭）：固定 commit `49774b31…` / PyPI sdist `flash_attn-2.8.3.post2.tar.gz`（sha256 `d0f9f0b0…`，BSD-3-Clause）经 `examples/local_cuda/prepare_flash_attention_forward.py` 受控裁剪为 forward-only head_dim 64 源码，隔离 CUDA 12.8.93 固定参数编译，候选 `dab4a335…` → 人工 `approved` → 构建 `5ecff6d6…` → bf16 门禁全通过 → timing；fp16 两次尝试均在 `mha_base / large_magnitude` 失败（最大绝对差 `0.0078125`，未放宽），最终 manifest 仅声明 `bf16`；backward / dropout / alibi / softcap / local / 其他 head dim 被裁剪，完整构建仍属后续增强。
- 阶段 7 实测（单会话协议冒烟，RTX 5060 Laptop 8GB）：KV cache `0.090240 ms`、量化 `0.276960 ms`、MoE `0.238608 ms`（均 fp32、500 样本 / 5 轮、构建产物测量；候选 `triton_kv_cache@1` / `triton_quant_gemm@1` / `triton_moe@1` 经人工闸门批准与隔离构建）。
- 阶段 6 实测（单会话协议冒烟，RTX 5060 Laptop 8GB）：五组件 fp32 各 500 样本 / 5 轮——激活 `0.038128 ms`、Norm `0.021696 ms`、RoPE `0.024016 ms`、融合 GEMM `0.081728 ms`、采样 `0.026192 ms`；L9 外部候选 ByteDance-Seed/VeOmni @ `68d112c4…` 门禁通过并入库（fp16 `gemm_odd`，中位 `0.034576 ms`）。
- 官方基线：cuBLAS fp32 `gemm_base` 中位 `0.047120 ms`（同版本对比 Triton `0.060192 ms`）；fp16 `gemm_base` Triton `0.035552 ms` / cuBLAS `0.024800 ms` / CUTLASS `0.101920 ms`（CUTLASS 含 CuTe DSL 包装层开销，仅作分列比较）。
- 阶段 4 候选：FlashAttention 固定 commit `b4a674a` 因 py311/cu128 无二进制 wheel 被人工拒绝；本地 Triton 固定 commit `fc26be9` 被批准，构建产物 `34d9f5c5…` 完成后通过门禁并入库（500 样本 / 5 轮，中位 0.08496 ms）。
- 阶段 2 实测：4 个会话 × 2 实现 × 500 样本 / 5 轮；覆盖 2 个日历日期（2026-12-11 ×3、2026-12-12 ×1），稳定性 `available`（反转率 0、Spearman/Kendall 1.0）。
- 阶段 3 诊断：1 条真实 `cuda_events` timeline（100 样本，warmup 25）；`kernel_time_share=0.8940`、`launch_overhead=0.018165 ms/iteration`，两条规则均命中。阶段 8 起 `diagnose --tool nsys|ncu` 已自动调用 / 解析 Nsight 报告（失败保留 `not_available + reason`）。
- 代码 tag：`v0.10.0`（阶段 10，代码/测试提交 `a28c24b` / `1a7fba0`，tag 指向 `1a7fba0`）；`v0.9.0` 为阶段 9，`v0.8.0` 为阶段 8，`v0.7.0` 为阶段 7，`v0.6.0` 为阶段 6，`v0.5.0` 为阶段 5；阶段 11 L7 结项审查任务卡已建待 `/start`。
- 平台命令：`warp-gauge probe` / `run` / `diagnose` / `serve` / `candidate` / `build` 已可用；`run` 支持 `attention_smoke.json`、`gemm_smoke.json`、`kv_cache_smoke.json`、`quantization_smoke.json`、`moe_smoke.json`、`sampling_v2_smoke.json`、`attention_bf16_smoke.json`、`local_cuda_gemm_smoke.json` 以及激活 / Norm / RoPE / 融合 GEMM / 采样 v1 recipe；`/charts` 支持 `component` 过滤（含 `activation` / `norm` / `rope` / `fused_gemm` / `sampling` / `sampling_v2` / `kv_cache` / `quantization` / `moe`）；系统 `nvcc` 12.4 不支持 sm_120，本地 CUDA 源码构建使用隔离 CUDA 12.8（`WARP_GAUGE_CUDA_HOME`，阶段 9 实测 `tmp/stage8-runs/l1/cuda128-conda` 前缀），CUTLASS 基线走 `nvidia-cutlass-dsl==4.9.0`（`pip install -e '.[cutlass]'`）。


## 五分钟上手

需要 Python `>=3.11,<4`（正式测量用 3.11.x）与 Node.js 20 LTS；文档校验零第三方依赖。

```bash
# 1. 文档与骨架校验（零依赖；新鲜 clone 使用 CI 模式）
CI=1 python tests/check_docs.py

# 2. Python 3.11 测量环境
python3.11 -m venv .venv
.venv/bin/python -m pip install -e '.[dev]'

# 3. GPU 依赖：RTX 5060（sm_120）需要 cu128 构建
.venv/bin/python -m pip install torch --index-url https://download.pytorch.org/whl/cu128
# 可选：CUTLASS 基线（CuTe DSL，固定 4.9.0；不需要系统 nvcc）
.venv/bin/python -m pip install -e '.[cutlass]'

# 4. 全部测试
.venv/bin/python -m pytest tests/ -q

# 5. 覆盖率
.venv/bin/python -m pytest --cov=warp_gauge --cov-report=term-missing tests/ -q

# 6. 探测环境并跑单会话协议冒烟
.venv/bin/warp-gauge probe
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs

# 7. 对刚生成的 timing run 记录一条 timeline 诊断（替换 <run_id>）
.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool cuda_events

# 8. 只读 API（127.0.0.1:8000）
.venv/bin/warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000

# 9. 候选 → 人工闸门 → 隔离构建 → 只测量该构建
.venv/bin/warp-gauge candidate submit --file <candidate.json> --data tmp/runs
.venv/bin/warp-gauge candidate decide --candidate-id <id> --decision approved --by <name> --data tmp/runs
.venv/bin/warp-gauge build --candidate-id <id> --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs --build-artifact <build_id>

# 10. 本地 CUDA 算子（隔离 CUDA >=12.8 工具链；候选默认 private）
export WARP_GAUGE_CUDA_HOME=/path/to/cuda-12.8-prefix  # 需含 bin/nvcc 且支持 compute_120
.venv/bin/warp-gauge candidate submit --file examples/local_cuda/silu_candidate.json --data tmp/runs
.venv/bin/warp-gauge candidate decide --candidate-id <id> --decision approved --by <name> --data tmp/runs
.venv/bin/warp-gauge build --candidate-id <id> --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/activation_smoke.json --data tmp/runs --build-artifact <build_id>
# 预编译 .so：在候选 extensions.local_cuda 中设 mode=binary、binary_path、可选 binary_sha256
# FlashAttention forward-only 受控准备与验证（bf16，首次编译约数分钟）：
python examples/local_cuda/prepare_flash_attention_forward.py <flash_attn-2.8.3.post2.tar.gz> tmp/stage9-runs/flash-forward-src
.venv/bin/warp-gauge candidate submit --file examples/local_cuda/flash_attention_forward_candidate.json --data tmp/runs
```

前端（确保 `node --version` 为 20.x）：

```bash
npm --prefix web ci
npm --prefix web test
npm --prefix web run coverage
npm --prefix web run build
npm --prefix web run dev -- --host 127.0.0.1
# 浏览器级 E2E（Playwright 1.52.0；需 Chromium：npx playwright install chromium，或用 WG_CHROMIUM_PATH 指定；
# 脚本自动拉起 serve 8000 + Vite 5173；默认真实证据 tmp/stage9-runs/local-data，可用 WG_E2E_DATA 覆盖）
npm --prefix web run test:e2e
```

负责人本地完整文档校验使用不带 `CI=1` 的 `python tests/check_docs.py`，要求两个未入库输入件存在；CI 模式显式跳过输入件，不替代本地完整校验。

## 跑真实实验

```bash
.venv/bin/warp-gauge probe
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/gemm_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/activation_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/norm_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/rope_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/fused_gemm_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/sampling_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/sampling_v2_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/kv_cache_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/quantization_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/moe_smoke.json --data tmp/runs
```

`run` 先跑完整正确性门禁（组件 shape 矩阵 × 6 分布 × manifest 声明支持的 dtype；未声明的 dtype / `shape_constraints` 外 shape 记 `skipped + reason`），仅对通过候选执行对应固定协议（`attention_warm_v1` / `gemm_warm_v1` / `activation_warm_v1` / `norm_warm_v1` / `rope_warm_v1` / `fused_gemm_warm_v1` / `sampling_warm_v1` / `sampling_v2_warm_v1` / `kv_cache_warm_v1` / `quant_gemm_warm_v1` / `moe_warm_v1`；25 warmup + 100 样本 × 5 轮，顺序轮换），输出 `run_id` / `record_hash` / 样本数与中位延迟，并写入 append-only RunRecord。GEMM / 融合 GEMM / 量化 / MoE 门禁按矩阵级容差比较，`gemm_max / boundary_values` 在 fp16 下因参考输出溢出记 `skipped + reason`；KV cache 为 out-of-place 连续追加（不修改输入 cache）；量化参考为 INT8 对称 per-tensor 动态 W8A8 量化数学参考（非未量化 fp32 GEMM）；MoE 为 top-k 路由 + 专家加权累加（无容量丢弃，并列按专家索引升序）；采样 v1 为确定性过滤分布；采样 v2 由 seed 确定性生成 uniforms 作为输入进入 input trace，参考与 Triton 对同一 `logits + uniforms` 做确定性逆 CDF one-hot 采样。

外部固定 commit 候选示例（需先 `candidate submit` → 人工 `candidate decide --decision approved` → `build`；网络需可访问 `api.github.com`）：

```bash
# 用已有构建产物测量（例如 CUTLASS 基线构建 id）
.venv/bin/warp-gauge run --recipe recipes/gemm_fp16_smoke.json --data tmp/stage6-runs/data --build-artifact <build_id>
```

## 实测结果

| 实现 | 指标 | 边界 |
|---|---|---|
| `sdpa_math_wrapper@1` | 0.1552 ms 轮中位 | RTX 5060 8GB · `mha_base` · fp32 · normal · 单会话 5 轮 × 100 样本 |
| `triton_attention_fwd@1` | 0.0889 ms 轮中位 | 同上 |

> 单会话只证明协议链路，不声称跨日稳定复现、排序稳定性或跨机排名；失败 / 中断记录保留且可见。

阶段 2 追加 4 个真实会话（覆盖 2 个日期，每会话每实现 500 样本 / 5 轮）：

| 会话 | SDPA 轮中位 | Triton 轮中位 |
|---|---:|---:|
| 2026-12-11T15:53:06.098Z | 0.189344 ms | 0.088688 ms |
| 2026-12-11T15:53:10.363Z | 0.157616 ms | 0.088976 ms |
| 2026-12-11T15:53:14.552Z | 0.150896 ms | 0.089168 ms |
| 2026-12-12T10:32:19.992Z | 0.192592 ms | 0.087312 ms |

> 4 会话 / 2 日期，`stability_metric` 为 `available`：排序反转率 0.0、Spearman / Kendall 1.0；SDPA 会话 CI `[0.151232, 0.199712]`，Triton 会话 CI `[0.088560, 0.089744]`。仍只代表当前单机 4 会话，不构成跨机排名。

阶段 5 GEMM 候选（方案 A，2026-12-13，单会话协议冒烟）：

| 候选 | 构建 | 运行 | 结果 |
|---|---|---|---|
| `triton_gemm@1` @ `534fc6b` | `d130187a…`（`built`） | `run_id=01a26dec…` / `record_hash=7136e86d…` | 500 样本 / 5 轮，中位 `0.062672 ms`，p95 `0.084816 ms` |

> 单会话只证明 GEMM 门禁 → 构建 → 计时链路，不声称跨会话 / 跨机稳定性；`gemm_max / boundary_values` 的 fp16 参考溢出记 `skipped + reason`，不算通过。

阶段 8 采样 v2（2026-12-15，单会话协议冒烟，500 样本 / 5 轮）：

| 实现 | 协议 | 结果 |
|---|---|---|
| `triton_sampling_v2@1`（`sampling_v2`，fp32 `sample_v2_mixed`） | `sampling_v2_warm_v1` | 中位 `0.049888 ms`、p95 `0.072330 ms` |
| `triton_sampling@1`（`sampling` v1 回归，fp32 `sample_mixed`） | `sampling_warm_v1` | 中位 `0.026736 ms`、p95 `0.057262 ms` |

> 采样 v2 全矩阵 × 三档 dtype × 六分布门禁 `passed`；单会话只证明组件链路，不声称跨会话 / 跨机稳定性；不跨组件合并排名；证据见 `docs/记录/数据源手册.md` §3.8。

阶段 7 内存与精度组（2026-12-15，单会话协议冒烟，构建产物测量，500 样本 / 5 轮）：

| 组件 | 候选 / 协议 | 构建 | 结果 |
|---|---|---|---|
| KV cache | `triton_kv_cache@1` / `kv_cache_warm_v1` | `235ec683…`（built） | 中位 `0.090240 ms`、p95 `0.125043 ms` |
| 量化 | `triton_quant_gemm@1` / `quant_gemm_warm_v1` | `79f279f7…`（built） | 中位 `0.276960 ms`、p95 `0.356722 ms` |
| MoE | `triton_moe@1` / `moe_warm_v1` | `0857353a…`（built） | 中位 `0.238608 ms`、p95 `0.273050 ms` |

> 三个本地 Triton 候选均经负责人人工闸门 `approved` 后隔离构建；单会话只证明组件链路，不声称跨会话 / 跨机稳定性；不跨组件合并排名；证据见 `docs/记录/数据源手册.md` §3.7。

## 诊断归因

诊断运行与 timing 运行分列：`diagnose` 以一条成功的 timing RunRecord 为父记录，写入新的 `timeline` / `profiling` RunRecord、`diagnostics.jsonl` 中的 `DiagnosticReport` / `RuleHit`，以及 `runs/<run_id>/timeline.json`（`cuda_events` / `nsys`）或 `profile.json`（`ncu`）证据；不改写父记录，剖析数字不进入验收对比表。

```bash
# 先取 timing run 的 run_id，再记录诊断
.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool cuda_events
# 自动调用 / 解析 Nsight（PATH 或 ~/.local/bin）；失败 / 权限 / 超时保留 not_available + reason
.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool nsys
.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool ncu
```

阶段 8 真实证据（2026-12-15，RTX 5060 Laptop 8GB，`mha_base` / fp32 / normal）：

| 工具 | 状态 | 窗口 | 关键指标 | 规则命中 |
|---|---|---|---|---|
| `nsys` | `available` | 100 次，warmup 25（cudaProfilerApi 捕获） | `_attention_fwd` 100 次；`kernel_ms_total=5.294554`、`kernel_ms_median=0.052765`、`kernel_time_share=0.817034`、`launch_overhead_ms_per_iteration=0.011857` | `kernel_time_share`、`launch_overhead` 均 `matched` |
| `ncu` | `available` | `--set basic`，`--profile-from-start off`，1 launch | `_attention_fwd` `duration_ms=0.122624`、Compute 14.55%、Memory 25.24%、Occupancy 8.33%、Registers 255、Shared 65536 B | `sm_throughput`、`memory_throughput`、`achieved_occupancy` 均 `matched` |

> `nsys` 运行 `run_id=01a27a27-defd-7228-9b4b-fa578a0d6832`、`diag_id=d09a20299f3ec3ee…`；`ncu` 运行 `run_id=01a27a28-188d-7bb0-bfd5-ffcdb85c693d`、`diag_id=b89a6927bf21350a…`。规则阈值：`kernel_time_share < 0.95`、`launch_overhead_ms_per_iteration > 0.005 ms`、Nsight Compute 吞吐 / occupancy 低于 60% / 60% / 30% 命中；仅单机诊断，不构成跨机结论。`cuda_events` 行为保留（阶段 3 证据：`run_id=01a26a3b-399a-73e6-be0e-9b9fb42ee99a`，`kernel_time_share=0.8940`、`launch_overhead=0.018165 ms/iteration`）。

## 候选与构建

阶段 4 把候选接入做成可审计链路：`CandidateCard` 记录来源、固定 commit、许可、硬件、dtype 与声称值（强制标「未复现」）；`GateDecision` 记录人工 `approved` / `rejected`（拒绝写原因）；`build` 只接受 approved 候选，按固定 commit 取源码快照、记录产物 hash 与 builder digest，并在临时目录执行一次 kernel 验证；`run --build-artifact` 只测量该构建的最终 manifest，仍走完整正确性门禁。

阶段 4 真实证据（2026-12-12，RTX 5060 Laptop 8GB）：

| 候选 | 固定 commit | 闸门 | 结果 |
|---|---|---|---|
| FlashAttention | `b4a674a` | `rejected` | py311/cu128 `pip download --only-binary=:all: flash-attn==2.8.3.post2` 返回 `No matching distribution`；日志保留 |
| 本地 Triton | `fc26be9` | `approved` | 构建 `34d9f5c5…`；`run_id=01a26afc-131d-7b3b-a53a-002f590f5804`，500 样本 / 5 轮，中位 0.08496 ms |

> 构建成功不等于测量通过；候选 / 闸门 / 构建记录分列，作者声称值不进入结论。私有 / 闭源候选不进入公开检索与公开导出。

## 面板 / 可视化

阶段 2 前端位于 `web/`：读取 `/runs`、`/views`、`/charts`、`/diagnosis`、`/environment`、`/candidates`、`/builds`、`/coverage`，展示速度 × 正确性 Pareto、逐实现对比（IQR / 95% CI / 误差棒）、shape×dtype 热力、测量血缘、趋势稳定性；每图绑定问句、显示测量条件水印与失败点，可导出单图 SVG（公开导出过滤 private / closed）。roofline 在峰值带宽未获得时显示 `not_available + reason`，不编造 SOL。

阶段 9 UI 门面强化（2026-12-16）：新增组件覆盖地图（覆盖 / 仅失败 / 未运行、实现数、成功 / 失败记录，点击切换组件）、顶部 KPI 概览与分区导航、诊断规则指引（命中规则时给出建议观察计数器 / 排查下一步 / 复测图）、候选声称值 `unreproduced` 展示与本地 CUDA 构建元数据、公开 HTML 可引用报告导出（从公开 API 生成，过滤 private / closed）、深浅色主题切换、响应式与可访问性样式；图表继续保留水印、失败点与单图 SVG 导出。阶段 9 前端 18 项 vitest（新增报告构建 / 覆盖地图 / 规则引导 / 本地 CUDA 展示）。

阶段 10 UI 门面完善与交互体验收口（2026-12-17）：真实浏览器审视与修复；规则引导增加复测图锚点（`#chart-*`），图表 Pareto 点 / 对比条 / 热力单元格可点击或键盘选中查看详情与来源记录，失败记录联动诊断筛选；候选 / 构建 / 本地 CUDA 结构化元数据展示；构建卡新增只读「查看构建日志 / 下载 build.log」（`GET /builds/{id}/log`，private / closed 默认过滤）；新增 Playwright 浏览器级 E2E（10 张截图视觉回归基线、3 个下载断言、桌面/移动与深浅色、空态/错误态/失败态）；移动端图表内部可横向滚动保证可读性；前端 vitest 19 项。

阶段 3 诊断区读取 `/diagnosis`：展示工具、窗口、规则命中、证据引用与归因文本；工具缺失显示 `not_available + reason`，没有诊断记录显示 `not_run`；从血缘图和运行表的「下钻」按 `run_id` 过滤。timeline / profiling 数字只在诊断区展示，不进入验收对比图。

阶段 4 候选区读取 `/candidates`、`/builds`：展示来源、许可、固定 commit、可见性、闸门状态与拒绝原因、构建状态与原因；`not_run` / `rejected` / `skipped` 空态可见。候选区不进入 SVG 导出。

## 加一个方法 / 扩展

目标契约（阶段 1 已实现最小版本）：**一个实现 = 一份 `ImplementationManifest` + 一份构建描述 + 一组冒烟输入 + 一个适配器入口**，不改核心代码即可接入。字段见 `docs/设计方案.md` §3.1。

## 命令速查

| 目的 | 命令 |
|---|---|
| 文档校验（负责人本地完整） | `python tests/check_docs.py` |
| 文档校验（新鲜 clone / CI） | `CI=1 python tests/check_docs.py` |
| 全部测试 | `.venv/bin/python -m pytest tests/ -q` |
| Python 覆盖率 | `.venv/bin/python -m pytest --cov=warp_gauge --cov-report=term-missing tests/ -q` |
| 单测单个文件 | `.venv/bin/python -m pytest tests/test_docs.py -q` |
| 单测单个用例 | `.venv/bin/python -m pytest tests/test_docs.py::test_bootstrap_docs_complete -q` |
| 环境探测 | `.venv/bin/warp-gauge probe` |
| 单会话真实运行 | `.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json` / `recipes/gemm_smoke.json`；组件：`recipes/activation_smoke.json` / `norm_smoke.json` / `rope_smoke.json` / `fused_gemm_smoke.json` / `sampling_smoke.json` / `sampling_v2_smoke.json` / `kv_cache_smoke.json` / `quantization_smoke.json` / `moe_smoke.json` |
| 诊断运行（timeline） | `.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --parent-run <run_id> --tool cuda_events` |
| 诊断运行（Nsight 自动接入） | `.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --parent-run <run_id> --tool nsys` / `--tool ncu` |
| 提交候选卡 | `.venv/bin/warp-gauge candidate submit --file <candidate.json> --data tmp/runs` |
| 记录闸门决定 | `.venv/bin/warp-gauge candidate decide --candidate-id <id> --decision approved --by <name> --data tmp/runs`（`rejected` 加 `--reason`） |
| 隔离构建（仅 approved） | `.venv/bin/warp-gauge build --candidate-id <id> --data tmp/runs`（本地 CUDA 源码需 `WARP_GAUGE_CUDA_HOME=<cuda>=12.8`） |
| 只测量构建产物 | `.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs --build-artifact <build_id>`（FlashAttention forward-only 用 `recipes/attention_bf16_smoke.json`） |
| 本地 CUDA 示例 | `candidate submit --file examples/local_cuda/silu_candidate.json` / `gemm_candidate.json`；运行 `--recipe recipes/activation_smoke.json` / `recipes/local_cuda_gemm_smoke.json` |
| 本地 CUDA 二进制模式 | 候选 `extensions.local_cuda.mode=binary` + `binary_path`（可选 `binary_sha256`），`build` 校验 hash / ELF / PyInit / 冒烟 |
| FlashAttention 受控准备 | `python examples/local_cuda/prepare_flash_attention_forward.py <flash_attn-2.8.3.post2.tar.gz> tmp/stage9-runs/flash-forward-src` |
| 只读 API | `.venv/bin/warp-gauge serve --data tmp/runs` |
| 候选 / 构建 API | `curl 'http://127.0.0.1:8000/candidates?include_private=true'` / `curl 'http://127.0.0.1:8000/builds?include_private=true'` |
| 构建日志 API（只读） | `curl 'http://127.0.0.1:8000/builds/<build_id>/log?include_private=true'`（默认过滤 private / closed；不暴露源码 / 二进制） |
| 图表 API | `curl 'http://127.0.0.1:8000/charts?include_private=true'`；按组件 `curl 'http://127.0.0.1:8000/charts?component=gemm&include_private=true'` |
| 诊断 API | `curl 'http://127.0.0.1:8000/diagnosis?include_private=true&rule_id=launch_overhead'` |
| 组件覆盖地图 API | `curl 'http://127.0.0.1:8000/coverage?include_private=true'`（只读派生；默认过滤 private / closed） |
| 公开报告导出 | 前端顶部「导出公开报告（HTML）」；从公开 API 生成，含 run_id / record_hash / chart_id / 失败点 |
| 前端测试 / 覆盖率 / 构建 | `npm --prefix web test` / `npm --prefix web run coverage` / `npm --prefix web run build` |
| 浏览器级 E2E / 视觉回归 | `npm --prefix web run test:e2e`（默认真实证据 `tmp/stage9-runs/local-data`；`WG_UPDATE_BASELINES=1` 刷新 `web/e2e/baselines/`；`WG_E2E_DATA` 指定其他真实目录） |
| 前端开发服务器 | `npm --prefix web run dev -- --host 127.0.0.1`（需先启动 `serve`） |
| 阶段开工 | `/start` |
| 阶段收尾 | `/end` |

## 边界与不做项

- 不做 LLM 自动生成 / 自动改写 kernel（已否决，见决策台账 D16）。
- 不做多用户在线服务 / 云端 SaaS；首版是本地单机工具。
- 不做模型训练 / 微调；测的是算子实现，不是模型质量。
- 不集成来源不明的实现；公开实现须有名来源、固定 commit 与许可登记。
- 不把作者声称的性能值写进结论；声称值只作候选卡元数据并标「未复现」。
- 不自动批准候选；拒绝必须写原因，构建必须由人工闸门 `approved` 解锁。
- 不伪造固定 commit、构建产物 hash、builder digest 或安装成功；构建成功不等于测量通过。
- 不把 4 会话 / 2 日期包装成跨机稳定性；跨机排名仍需独立证据。
- 采样 v1 仅做确定性 temperature / top-k / top-p 过滤与重归一化（无随机抽样、无 seed）；采样 v2 使用 seed 确定性 uniforms 进入 input trace，参考 / Triton 做确定性逆 CDF one-hot 采样（不采用不可复现随机门禁）；Gumbel-max、可配置 RNG 算法留待后续。
- KV cache v1 仅 out-of-place 连续追加（不修改输入缓存）；paged / block-table / in-place 更新留待 v2。量化 v1 仅 INT8 对称 per-tensor 动态 W8A8；非对称 zero-point、per-channel / per-block scale、FP8、INT4 打包留待后续。MoE v1 为 top-k 路由 + 专家加权累加（无容量丢弃）；容量因子 / token drop / auxiliary loss 留待 v2。
- 外部快照构建不执行外部仓库脚本；当前仅支持声明 Python 入口的加载与计时；本地 CUDA 源码构建只执行固定编译模板（不执行外部 `setup.py` / shell 脚本），系统 nvcc 12.4 不支持 sm_120，需隔离 CUDA >=12.8 工具链；CUTLASS C++ 构建未支持（基线走 CuTe DSL 4.9.0）。
- 本地 CUDA 接入首批支持 `attention` / `gemm` / `activation` 调用约定；任意全新自定义算子需要用户提供 shape 规格与 PyTorch 参考实现契约，留待后续；二进制模式可复现性弱于源码模式（明确标注 `binary_only_weaker`）。
- FlashAttention 仅以受控 forward-only head_dim 64 / bf16 构建通过门禁；fp16 在 `mha_base / large_magnitude` 门禁失败未放宽阈值；backward / dropout / alibi / softcap / local / 其他 head dim 未构建，完整工程构建仍属后续增强。
- 私有源码不进检索回路、不进公开导出报告；本地 CUDA 候选默认 `visibility=private`；SVG 公开导出与公开 HTML 报告均过滤 private / closed。
- 继续遗留（决策台账 D18 / 状态 §8 L12–L19，后期继续开发，不静默删除）：FlashAttention 完整能力（fp16 / backward / 其他 head dim）、N9 自动发现源、N8 同实现多版本 A/B 与迭代曲线、N5 高级剖析过滤/报告导入/源码级归因、N10 容器/精确锁版/归档模式/双语材料、浏览器级截图与视觉回归、峰值带宽 / 真实 Roofline 数据、任意全新自定义算子契约与 HIP/多硬件后端；L4 / L11 接受不关闭。
- 默认零云端支出；确需云端 GPU 逐次向负责人申请；通信 / 多卡登记 L11 继续遗留，不伪造。

## 文档

| 问题 | 文档 |
|---|---|
| 我要什么、哪些已拍板 | [`docs/参考/原始需求.md`](docs/参考/原始需求.md) |
| 为什么这么定、代价、推翻判据 | [`docs/决策台账.md`](docs/决策台账.md) |
| 系统长什么样、为什么 | [`docs/设计方案.md`](docs/设计方案.md) |
| 怎么干活、红线、DoD、验收 | [`docs/执行手册.md`](docs/执行手册.md) |
| 文档版本 ↔ tag | [`docs/文档维护日志.md`](docs/文档维护日志.md) |
| 现在到哪、下一步 | [`docs/状态.md`](docs/状态.md) |
| 在仓库里干活守什么 | [`CODEBUDDY.md`](CODEBUDDY.md) |
| 人怎么参与、提交规范 | [`CONTRIBUTING.md`](CONTRIBUTING.md) |
| 变更记录 | [`CHANGELOG.md`](CHANGELOG.md) |

## 许可证

[Apache-2.0](LICENSE)。
