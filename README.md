# WarpGauge

**A Trustworthy LLM Kernel Lab** — 面向大模型算子的可信测量、对比与可视化实验台。

> **文件名**：README.md（固定，不带版本号）
> **当前版本**：v0.21 · **对应 tag**：`v0.10.0` · **生成日期**：2026-12-17
> **维护方**：Agent · **上游文档**：设计方案 · 执行手册
> **标注约定**：已定 · 待实测 · 已否决 · `—` 空态
> **本文档唯一回答的问题**：人怎么安装、怎么跑、怎么用、怎么参与贡献

![Release](https://img.shields.io/github/v/tag/tochikoma777/WarpGauge?label=release&color=2563eb)
![License](https://img.shields.io/badge/license-Apache--2.0-blue)
![Python](https://img.shields.io/badge/python-3.11-3776AB?logo=python&logoColor=white)
![Node](https://img.shields.io/badge/node-20%20LTS-5FA04E?logo=nodedotjs&logoColor=white)
![Tests](https://img.shields.io/badge/tests-pytest%20190%20%7C%20vitest%2019-brightgreen)
![Docs](https://img.shields.io/badge/docs-check__docs%20passing-brightgreen)

> **名称声明**：WarpGauge 与 `warpdotdev/Warp`（终端 / agentic 开发环境）及 NVIDIA Warp / `warp-lang`（GPU 仿真与 kernel 框架）**无关联**。本项目是独立的 LLM 算子测量与可视化实验台。

## 目录

- [为什么是 WarpGauge](#为什么是-warpgauge)
- [核心特性](#核心特性)
- [界面预览](#界面预览)
- [支持的组件与实现](#支持的组件与实现)
- [快速开始](#快速开始)
- [典型工作流](#典型工作流)
- [代表性实测结果](#代表性实测结果)
- [诊断与规则](#诊断与规则)
- [可视化与只读 API](#可视化与只读-api)
- [架构与核心不变量](#架构与核心不变量)
- [接入新算子](#接入新算子)
- [开发与测试](#开发与测试)
- [边界与已知限制](#边界与已知限制)
- [路线图](#路线图)
- [文档](#文档)
- [贡献](#贡献)
- [许可证与声明](#许可证与声明)

## 为什么是 WarpGauge

做 LLM 算子优化时，最常遇到三个问题：

- **作者说很快，自己却复现不出来**：缺少固定提交、环境指纹、编译参数与原始样本，数字无法追溯。
- **同一份代码，今天和明天差一大截**：没有统一热身、采样、轮换与跨日复测，就分不清是真实差异还是噪声。
- **知道慢，却不知道慢在哪**：计时结果和性能剖析混在一起，问题定位靠猜。

WarpGauge 把「正确性门禁 → 固定协议计时 → 不可变记录 → 稳定复现分析 → 可视化与诊断」做成一条本地可复现的流水线：**正确性先于性能，声称值一律标 `unreproduced` 并重新实测，失败记录保留可见，剖析数字只进诊断区**。它面向 LLM 算子开发者、推理框架工程师、需要评估私有 kernel 的团队，以及希望把性能结论做成可审计证据的研究者。

## 核心特性

- **正确性先于性能**：参考实现、按 dtype 分档容差、多输入分布（含大值 / 近零 / 负值 / 非均匀 / 边界值）、NaN/Inf、确定性、捷径检测；没过门禁的实现不会进入性能排名。
- **统一计时协议**：25 次 warmup + 100 样本 × 5 轮、多实现顺序轮换、CUDA events 计时；结果不是单个中位数，而是带样本、轮次、IQR/MAD、bootstrap CI 与可比性分组的完整视图。
- **可追溯的测量血缘**：append-only `RunRecord` + 内容寻址产物 + SHA-256 哈希 + 完整环境指纹；图上的每个点都能下钻到来源运行与原始样本。
- **图表可复算、可审计**：`ChartSpec` 绑定问句、来源 `record_hash`、可比性分组与水印；不截断坐标轴、不省略误差棒、不隐藏失败点与未过门禁点。
- **测试与分析分离**：计时运行 / 时间线采样 / 深度剖析三类记录分列；`cuda_events`、`nsys`、`ncu` 自动采集或保留 `not_available + reason`，剖析数字只用于诊断。
- **人工闸门与私有隔离**：候选必须经人工 `approved` 才能隔离构建；私有实现默认 `private`，不进公开检索、公开导出与公开报告；声称值只是候选元数据，强制标 `unreproduced`。
- **多实现与本地 CUDA 接入**：支持 PyTorch 参考、Triton、cuBLAS、CUTLASS CuTe DSL，以及本地 CUDA C++ 源码编译和预编译 `.so` 二进制注册。
- **美且可信的界面**：深浅色主题、响应式布局、Pareto / 对比 / 热力 / 血缘 / 稳定性 / Roofline 空态、组件覆盖地图、诊断规则引导、交互下钻、SVG 与公开 HTML 报告导出；配套 Playwright 真实浏览器测试与视觉回归基线。

## 界面预览

| 总览与组件覆盖地图 | 图表、下钻与诊断引导 |
|---|---|
| ![WarpGauge 总览界面](web/e2e/baselines/desktop-light-top.png) | ![WarpGauge 图表界面](web/e2e/baselines/desktop-light-charts.png) |

> 截图为真实证据数据驱动的浏览器基线（`web/e2e/baselines/`，共 10 张，覆盖深浅色、移动端、空态 / 错误态 / 失败态）。本地启动方式见[快速开始](#快速开始)。

## 支持的组件与实现

| 组件 | 计时协议 | 已接入的代表实现 / 基线 | 说明 |
|---|---|---|---|
| Attention | `attention_warm_v1` | PyTorch SDPA `sdpa_math_wrapper@1`、Triton `triton_attention_fwd@1`、本地 CUDA/FlashAttention `local_cuda@1` | MHA/GQA、causal、head_dim 64；FlashAttention 受控范围为 forward-only / head_dim ≤ 64 / bf16 |
| GEMM | `gemm_warm_v1` | Triton `triton_gemm@1`、cuBLAS `cublas_torch_mm@1`、CUTLASS CuTe DSL 基线、本地 CUDA GEMM 示例、外部固定 commit 候选 | 5 shape × 3 dtype × 6 分布；matrix 容差 |
| 融合 GEMM | `fused_gemm_warm_v1` | Triton `triton_fused_gemm@1` | bias + GELU tanh |
| Norm | `norm_warm_v1` | Triton `triton_rmsnorm@1` | RMSNorm，eps = 1e-5 |
| RoPE | `rope_warm_v1` | Triton `triton_rope@1` | split-half，base = 10000 |
| 激活 | `activation_warm_v1` | Triton `triton_silu@1`、本地 CUDA SiLU 示例 | SiLU |
| 采样 v1 | `sampling_warm_v1` | Triton `triton_sampling@1` | 确定性 temperature / top-k / top-p 过滤与重归一化 |
| 采样 v2 | `sampling_v2_warm_v1` | Triton `triton_sampling_v2@1` | seed 确定性 uniforms 进入 input trace；逆 CDF one-hot |
| KV cache | `kv_cache_warm_v1` | Triton `triton_kv_cache@1` | out-of-place 连续追加，不修改输入缓存 |
| 量化 | `quant_gemm_warm_v1` | Triton `triton_quant_gemm@1` | INT8 对称 per-tensor 动态 W8A8 量化 GEMM |
| MoE | `moe_warm_v1` | Triton `triton_moe@1` | top-k 路由 + 专家加权累加，并列按专家索引升序 |

> 所有实现均先走对应组件形状矩阵的正确性门禁；`dtype_support` / `shape_constraints` 未声明项记为 `skipped + reason`，不计为通过。

## 快速开始

### 环境要求

| 依赖 | 要求 |
|---|---|
| Python | `>=3.11,<4`（正式测量建议 3.11.x） |
| Node.js | 20 LTS（仅运行前端需要） |
| GPU | 仅真实 GPU 测量需要；RTX 5060（sm_120）使用 PyTorch cu128 wheel。只跑文档校验和 CPU 测试可不装 GPU 依赖 |
| CUDA 工具链 | 本地 CUDA **源码构建**需要隔离的 CUDA ≥ 12.8（通过 `WARP_GAUGE_CUDA_HOME` 指向含 `bin/nvcc` 且支持 `compute_120` 的前缀）；二进制 `.so` 模式不调用 `nvcc` |

### 安装

```bash
git clone https://github.com/tochikoma777/WarpGauge.git
cd WarpGauge

# Python 3.11 虚拟环境与运行时 + 测试依赖
python3.11 -m venv .venv
.venv/bin/python -m pip install -e '.[dev]'

# 真实 GPU 测量依赖（RTX 5060 / sm_120）
.venv/bin/python -m pip install torch --index-url https://download.pytorch.org/whl/cu128
# triton 通常随 torch wheel 带入；如缺失再执行：
# .venv/bin/python -m pip install -e '.[gpu]'

# 可选：CUTLASS CuTe DSL 基线（固定 nvidia-cutlass-dsl==4.9.0，不依赖系统 nvcc）
.venv/bin/python -m pip install -e '.[cutlass]'

# 前端依赖
npm --prefix web ci
```

### 3 分钟跑通第一个实验

```bash
# 1. 文档与骨架校验（零依赖；新鲜 clone / CI 场景带 CI=1）
CI=1 python3 tests/check_docs.py

# 2. 打印真实环境指纹
.venv/bin/warp-gauge probe

# 3. 对 Attention 跑一轮完整正确性门禁 + 计时
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs
```

`run` 会先执行完整正确性门禁，通过后按固定协议计时，并输出 `run_id`、`record_hash`、样本数 / 轮数、中位与 p95 延迟；数据写入 `tmp/runs`。单会话结果只证明协议链路，不构成跨机稳定性结论。

### 打开可视化界面

```bash
# 终端 1：启动只读 API（默认 http://127.0.0.1:8000）
.venv/bin/warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000

# 终端 2：启动前端开发服务器（Vite 代理全部只读路由）
npm --prefix web run dev -- --host 127.0.0.1
```

浏览器打开 `http://127.0.0.1:5173`，即可查看图表、组件覆盖地图、诊断区、候选与构建详情，并导出公开 SVG / HTML 报告。

> 本地 CUDA 候选默认 `visibility=private`。需要在本地查看私有记录时，在 API 查询显式带 `include_private=true`；公开导出与公开报告仍会自动过滤 private / closed。

### 跑测试

```bash
.venv/bin/python -m pytest tests/ -q
.venv/bin/python -m pytest --cov=warp_gauge --cov-report=term-missing tests/ -q

npm --prefix web test
npm --prefix web run build
```

## 典型工作流

### 1. 直接测量一个组件

```text
recipe（组件 + shape + dtype + 协议）
        │
        ▼
正确性门禁（shape 矩阵 × 6 分布 × 声明支持的 dtype）
        │ passed
        ▼
固定协议计时（25 warmup + 100 样本 × 5 轮，顺序轮换）
        │
        ▼
RunRecord / ViewMetric → ChartSpec → 只读 API → 前端图表 / 导出
```

```bash
.venv/bin/warp-gauge run --recipe recipes/gemm_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/activation_smoke.json --data tmp/runs
```

配方都在 `recipes/` 下，覆盖 Attention、GEMM、激活、Norm、RoPE、融合 GEMM、采样 v1/v2、KV cache、量化、MoE，以及本地 CUDA 和 fp16/bf16 对比配方。`--no-gate` 会被直接拒绝，正确性门禁不可跳过。

### 2. 接入候选实现：提交 → 人工闸门 → 隔离构建 → 测量

```text
candidate submit → candidate decide（人工 approved / rejected）
        → build（固定 commit 快照 + 产物 hash + builder digest）
        → run --build-artifact（再次过门禁）→ 计时入库
```

```bash
# 提交候选卡（来源、固定 commit、许可、dtype/shape 约束、声称值等）
.venv/bin/warp-gauge candidate submit --file <candidate.json> --data tmp/runs

# 人工闸门：只有最新决定为 approved 才能构建；拒绝必须写原因
.venv/bin/warp-gauge candidate decide --candidate-id <id> --decision approved --by <name> --data tmp/runs

# 隔离构建（外部 GitHub 固定 commit、本地 CUDA 源码 / 二进制均走此入口）
.venv/bin/warp-gauge build --candidate-id <id> --data tmp/runs

# 只测量该构建产物的最终 manifest
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs --build-artifact <build_id>
```

- 外部固定 commit 源支持 GitHub tarball / 声明文件列表快照；构建不在候选仓库执行上游脚本。
- 作者声称值只保存在候选卡中并强制标 `unreproduced`，不会进入结论或排名。
- 私有 / 闭源候选默认不进入公开列表、公开导出与公开检索。

### 3. 诊断一次慢运行

```bash
# 先用 run 取到可成功的 timing run_id，再对父记录做诊断
.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json \
  --data tmp/runs --parent-run <run_id> --tool cuda_events

# nsys / ncu 自动调用与解析；缺失 / 权限不足 / 超时保留 not_available + reason
.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json \
  --data tmp/runs --parent-run <run_id> --tool nsys
.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json \
  --data tmp/runs --parent-run <run_id> --tool ncu
```

诊断会写入独立的 `timeline` / `profiling` RunRecord、`DiagnosticReport` / `RuleHit` 及 `timeline.json` / `profile.json` 证据，不改写父时序记录。在页面「诊断与引导」中可查看规则命中、证据引用与复测图入口。

### 4. 本地 CUDA 算子

```bash
# 指向隔离的 CUDA ≥12.8 前缀（含 bin/nvcc 且支持 compute_120）
export WARP_GAUGE_CUDA_HOME=/path/to/cuda-12.8-prefix

.venv/bin/warp-gauge candidate submit --file examples/local_cuda/silu_candidate.json --data tmp/runs
.venv/bin/warp-gauge candidate decide --candidate-id <id> --decision approved --by <name> --data tmp/runs
.venv/bin/warp-gauge build --candidate-id <id> --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/activation_smoke.json --data tmp/runs --build-artifact <build_id>
```

- `examples/local_cuda/` 提供 `silu.cu` / `gemm.cu`、对应候选卡与 FlashAttention forward-only 受控准备脚本。
- 预编译 `.so` 模式：候选 `extensions.local_cuda.mode=binary`，填写 `binary_path`（可选 `binary_sha256`）；`build` 会做 hash / ELF / `PyInit_*` / 加载冒烟校验，并标注 `reproducibility=binary_only_weaker`。
- FlashAttention 受控构建前先运行：

```bash
python examples/local_cuda/prepare_flash_attention_forward.py \
  <flash_attn-2.8.3.post2.tar.gz> tmp/stage9-runs/flash-forward-src
```

## 代表性实测结果

以下数字来自仓库内真实 `RunRecord` / `BuildArtifact` / `DiagnosticReport`（RTX 5060 Laptop 8GB，除非另有说明）。**除多会话稳定性实验外，其余均为单会话协议冒烟，不构成跨机排名或跨组件排名。**

| 场景 | 实现 | 结果 | 备注 |
|---|---|---|---|
| Attention 多会话稳定性 | SDPA / Triton | 4 会话 / 2 日期；`stability_metric=available`，排序反转率 0.0，Spearman/Kendall 1.0 | 会话轮中位 Triton 约 0.087–0.089 ms，SDPA 约 0.151–0.193 ms；仅单机证据 |
| GEMM（`gemm_base`，fp32） | `triton_gemm@1` 构建产物 | 中位 0.062672 ms，p95 0.084816 ms | 500 样本 / 5 轮；构建 `d130187a…` |
| GEMM 同版本基线对比（`gemm_base`） | Triton / cuBLAS / CUTLASS | fp32：0.060192 / 0.047120 ms；fp16：0.035552 / 0.024800 / 0.101920 ms | CUTLASS 走 CuTe DSL 包装层，含布局搬运与 clone 开销，仅分列比较 |
| 本地 CUDA 示例 | SiLU 源码 / 二进制、GEMM 示例 | 0.011664 / 0.037488 / 0.011136 ms | 二进制复用同一 `.so`，`binary_only_weaker`，不与源码模式合并排名 |
| FlashAttention 受控版 | `local_cuda@1`（forward-only，bf16） | 中位 0.019952 ms，p95 0.056371 ms | fp16 在 `mha_base / large_magnitude` 门禁失败（`max_abs_diff=0.0078125`），未放宽容差 |
| 内存与精度组 | KV cache / 量化 / MoE | 0.090240 / 0.276960 / 0.238608 ms | 三组件各 500 样本 / 5 轮，均经人工闸门与隔离构建 |
| 采样 | sampling v2 / sampling v1 回归 | 0.049888 / 0.026736 ms | v2 使用 seed 确定性 uniforms 与逆 CDF one-hot |

完整命令、`run_id`、`record_hash`、构建 ID 与失败证据见 [`docs/记录/数据源手册.md`](docs/记录/数据源手册.md)；阶段验收报告见 [`docs/记录/验收报告/`](docs/记录/验收报告/README.md)。

## 诊断与规则

诊断工具与规则库内置在平台中，页面按命中规则给出「建议观察哪些计数器、下一步怎么排查、去哪张复测图确认」的引导：

| 规则 ID | 工具 | 命中条件 |
|---|---|---|
| `kernel_time_share` | `cuda_events` / `nsys` | `kernel_time_share < 0.95` |
| `launch_overhead` | `cuda_events` / `nsys` | `launch_overhead_ms_per_iteration > 0.005 ms` |
| `sm_throughput` | `ncu` | Compute (SM) throughput < 60% |
| `memory_throughput` | `ncu` | Memory throughput < 60% |
| `achieved_occupancy` | `ncu` | Achieved occupancy < 30% |

- `diagnose` 支持 `--tool cuda_events|nsys|ncu`，也支持 `--iterations` / `--warmup` 控制时间线采样窗口。
- 工具缺失、权限不足（如 `ERR_NVGPUCTRPERM`）、超时或解析失败不会伪造成功，而是保留 `not_available + reason` 与失败记录。
- `nsys` 使用 `cudaProfilerApi` 精确捕获计时窗口；`ncu` 使用 `--profile-from-start off --launch-count 1 --set basic --csv` 只采目标 kernel。
- 剖析数字只进入诊断区；不与 timing 验收结果混算，也不进入对比图排名。

## 可视化与只读 API

前端位于 `web/`（React 18 + Vite 5 + TypeScript 5.5 + Vitest 2 + Playwright 1.52），核心页面能力：

- **组件覆盖地图**：按组件展示覆盖 / 仅失败 / 未运行、实现数、成功 / 失败记录与可见性；点击卡片切换组件。
- **六类图表**：速度 × 正确性 Pareto、逐实现指标对比、shape × dtype 热力、测量血缘、趋势稳定性与离散度、Roofline；每张图绑定问句、显示测量条件水印与失败点；缺数据时显式 `not_available / insufficient + reason`。
- **交互下钻**：Pareto 点 / 对比条 / 热力单元格可点击或键盘选中查看详情、来源记录与复测图；失败记录可联动诊断筛选。
- **候选与构建**：展示来源、许可、固定 commit、可见性、闸门状态与拒绝原因、构建元数据（含本地 CUDA mode / binding / nvcc / source hash 等），并可只读查看 / 下载 `build.log`。
- **导出**：单图 SVG、公开 HTML 可引用报告；公开导出过滤 private / closed 内容，不含私有构建日志或源码。
- **体验**：深浅色主题、响应式布局、移动端图表内部横向滚动、可访问焦点与减少动效偏好。

只读 API（由 `warp-gauge serve` 提供）：

| 端点 | 说明 |
|---|---|
| `GET /health` | 健康检查 |
| `GET /environment` | 环境指纹 |
| `GET /runs` / `GET /runs/{run_id}` | 运行记录列表 / 单项 |
| `GET /views` | ViewMetric 派生指标 |
| `GET /charts` / `GET /charts/{chart_id}` | ChartSpec 图表（支持 `component` 过滤） |
| `GET /diagnosis` / `GET /diagnosis/{diag_id}` | 诊断报告（支持 `run_id` / `impl_id` / `rule_id` 过滤） |
| `GET /coverage` | 组件覆盖地图 |
| `GET /candidates` / `GET /candidates/{candidate_id}` | 候选卡与闸门状态 |
| `GET /builds` / `GET /builds/{build_artifact_id}` | 构建产物 |
| `GET /builds/{build_artifact_id}/log` | 构建日志只读查看 / 下载（最多返回前 200,000 字符；私有需 `include_private=true`） |
| `GET /manifests` / `GET /manifests/{impl_id}` | ImplementationManifest |

所有端点仅支持 `GET`；私有实现默认按可见性过滤，显式 `include_private=true` 才可见。

## 架构与核心不变量

```text
warp-gauge/
├── src/warp_gauge/          # Python 核心：契约 / 门禁 / 测量 / 记录 / 视图 / 分析 / API / CLI
│   ├── adapters/            # Triton / cuBLAS / 本地 CUDA 等适配器
│   ├── correctness.py       # 参考对比、容差、分布、确定性、捷径检测
│   ├── measure.py           # 固定测量协议与采样
│   ├── records.py           # append-only RunRecord / ArtifactRef / 血缘
│   ├── charts.py            # ChartSpec 与六类图表派生
│   ├── diagnosis.py         # cuda_events / nsys / ncu 采集解析与规则库
│   ├── retrieval.py         # 候选 / 闸门 / 隔离构建 / 外部与本地 CUDA 构建
│   └── local_cuda.py        # 本地 CUDA 源码受控构建与二进制注册
├── web/                     # React + Vite + TypeScript 可视化前端
│   └── e2e/                 # Playwright 浏览器级测试与视觉回归基线
├── recipes/                 # 可复现实验配方（组件 / shape / dtype / 协议 / 适配器）
├── examples/local_cuda/     # 本地 CUDA 示例与 FlashAttention 受控构建脚本
├── tests/                   # pytest 测试与零依赖文档校验
└── docs/                    # 需求 / 设计 / 状态 / 数据源 / 验收报告 / 指南
```

核心不变量：

1. **正确性门禁不可跳过**：`--no-gate` 在命令分发前被拒绝；未声明 dtype / shape 记 `skipped + reason`，不算通过。
2. **记录不可变**：`RunRecord` append-only；`ViewMetric`、`ChartSpec`、`DiagnosticReport` 由记录派生，不回写原始记录。
3. **测试与分析分离**：timing / timeline / profiling 三类运行分列，剖析数字不进入验收对比表。
4. **可见性隔离**：private / closed 默认不进公开列表、公开导出与公开报告；本地 CUDA 候选默认 `private`。
5. **失败可见**：失败 / 中断 / 拒绝 / `skipped` / `not_available` 均保留记录与原因，不伪造成功、不静默丢弃。
6. **声称值不是结论**：作者 / 公开资料性能数字只作候选卡元数据并强制 `unreproduced`。
7. **人工闸门**：候选必须由人 `approved`（拒绝写原因）；不自动批准、不自动合并排名。

## 接入新算子

接入一个实现的基本形态是：

```text
一个实现 = 一份 ImplementationManifest + 一份构建描述 + 一组冒烟输入 + 一个适配器入口
```

- **本地 CUDA C++ 源码**：在候选卡 `extensions.local_cuda` 中声明 `mode=source`、`component/call_style`（首批支持 `attention` / `gemm` / `activation`）、源码文件 / 包含目录、`binding_mode` 等；平台只执行固定 `nvcc` 编译模板，不执行上游 `setup.py` 或 shell 脚本。
- **本地预编译 `.so`**：`mode=binary` + `binary_path`（可选 `binary_sha256`）；平台做哈希、ELF、`PyInit_*`、加载与冒烟校验。
- **外部固定 commit 源**：支持 GitHub tarball 或 `github_files` 按文件快照；只加载声明的 Python 入口计时，不执行外部构建脚本。
- **内置适配器**：在 `src/warp_gauge/adapters/` 增加适配器，并注册 manifest / invoke / 构建验证器；新组件需补齐组件枚举、参考实现、shape 矩阵、容差、协议与冒烟配方。

详细字段与扩展契约见 [`docs/设计方案.md`](docs/设计方案.md) §3 / §7，示例见 [`examples/local_cuda/`](examples/local_cuda/)。

## 开发与测试

```bash
# 文档校验（零依赖；CI 模式跳过两个未入库负责人输入件）
CI=1 python3 tests/check_docs.py
python3 tests/check_docs.py               # 负责人本地完整校验（需两个未入库输入件存在）

# Python 测试
.venv/bin/python -m pytest tests/ -q
.venv/bin/python -m pytest tests/test_docs.py -q
.venv/bin/python -m pytest tests/test_docs.py::test_bootstrap_docs_complete -q
.venv/bin/python -m pytest --cov=warp_gauge --cov-report=term-missing tests/ -q

# 前端测试 / 构建 / 开发
npm --prefix web test                    # vitest run（19 项）
npm --prefix web run coverage
npm --prefix web run build               # tsc --noEmit && vite build
npm --prefix web run dev -- --host 127.0.0.1

# 浏览器级 E2E（Playwright 1.52.0；先准备 Chromium）
npm --prefix web run test:e2e
```

- **E2E 环境**：脚本自动拉起 / 关闭 `warp-gauge serve`（8000）与 Vite dev（5173），默认真实证据目录 `tmp/stage9-runs/local-data`；可用 `WG_E2E_DATA` 指定其他数据目录，`WG_CHROMIUM_PATH` 指定浏览器，`WG_BROWSER_LIBS` 注入运行库，`WG_UPDATE_BASELINES=1` 更新视觉基线（需人工核对截图）。
- **CI**：`.github/workflows/pr-smoke.yml` 在 `pull_request` 与 `push: main` 触发，使用 Python 3.11 执行 `CI=1 python tests/check_docs.py` 与 `CI=1 python -m pytest tests/ -q`，不安装 GPU 依赖。
- 本机默认 Node 版本可能偏低（实测阶段 10 E2E 在 Node 18.19.1 下通过），正式前端开发建议切换到 Node 20 LTS。

## 边界与已知限制

**不做的事**

- 不做 LLM 自动生成 / 自动改写 kernel（决策台账 D16 已否决）。
- 不做模型训练 / 微调，也不做多用户在线服务 / 云端 SaaS；当前是本地单机工具。
- 不集成来源不明的实现；不自动批准候选；不把作者声称值写进结论。
- 不伪造固定 commit、构建产物 hash、builder digest 或安装成功；构建成功不等于测量通过。
- 不把单机多会话结果包装成跨机稳定性；也不跨组件合并排名。

**当前已知边界**

- **跨机稳定性**：目前仅有单机 4 会话 / 2 日期证据；跨机 / 更多会话尚未获得。
- **FlashAttention**：仅支持受控 forward-only、head_dim ≤ 64、bf16 构建；fp16 在 `mha_base / large_magnitude` 门禁失败（未放宽容差）；backward / dropout / alibi / softcap / local / 其他 head dim 未构建。
- **CUTLASS / CUDA 工具链**：C++ CUTLASS 工具链未支持（基线走 CuTe DSL `4.9.0`）；系统 `nvcc 12.4` 不支持 sm_120，本地 CUDA 源码构建需隔离 CUDA ≥ 12.8。
- **组件范围**：KV cache v1 仅 out-of-place 连续追加；量化 v1 仅 INT8 对称 per-tensor 动态 W8A8；MoE v1 无容量丢弃；采样 v1 无随机抽样 / seed，v2 使用确定性逆 CDF one-hot（Gumbel-max / 可配置 RNG 未实现）。
- **Roofline / SOL**：峰值带宽未实测，`peak_bandwidth` 为空时返回 `not_available + reason`，不编造 SOL。
- **扩展后端**：本地 CUDA 首批仅支持 `attention` / `gemm` / `activation` 调用约定；任意全新自定义算子契约与 HIP / 多硬件后端尚未实现；通信 / 多卡因本地单卡无真实环境，登记遗留且不伪造。
- **证据存储**：运行数据与浏览器证据默认位于被 git 忽略的 `tmp/`；仓库内保留截图基线 `web/e2e/baselines/` 与文档中的 ID / hash，清理或换机前请自行归档原始证据。

**继续遗留（按 `docs/状态.md` §8 登记，不静默删除）**

- L12 FlashAttention 完整能力；L13 N9 自动发现源（当前需手工提交候选）；L14 N8 同实现多版本 A/B 与迭代曲线；L15 N5 高级剖析（窗口过滤 / 报告导入导出 / 源码级归因）；L16 N10 容器 / 精确锁版 / 归档模式 / 双语材料；L18 峰值带宽与真实 Roofline；L19 自定义算子契约与 HIP / 多硬件；L20 UI 进一步优化（负责人 2026-12-17 反馈后期再优化）。
- L4 `datasets/` 与 L11 通信 / 多卡为已确认「接受不关闭」项，详见 [`docs/状态.md`](docs/状态.md) §8。

## 路线图

**已完成**

- 可信测量闭环：契约 / 正确性门禁 / 固定协议 / append-only RunRecord / ViewMetric / 稳定性分析 / ChartSpec / 只读 API / React 图表与 SVG 导出。
- 组件覆盖：Attention、GEMM、融合 GEMM、Norm、RoPE、激活、采样 v1/v2、KV cache、量化、MoE。
- 检索与构建闭环：候选卡、人工闸门、隔离构建、外部固定 commit 构建、cuBLAS / CUTLASS 基线、本地 CUDA 源码与二进制接入。
- 诊断链路：`cuda_events`、`nsys` / `ncu` 自动采集解析、5 条规则与前端规则引导。
- UI 收口：设计系统、覆盖地图、公开报告、交互下钻、构建日志只读查看 / 下载、Playwright E2E 与视觉回归基线。

**后续按需**

1. L20 UI 具体问题清单落地优化（负责人给出清单或新任务卡后推进）。
2. L16 工程化与合规：容器 / digest、精确锁版、归档模式、中英双语材料。
3. L13 自动发现源采集（arXiv / GitHub / Papers With Code / 厂商 release notes / 社区榜单 → 候选卡 → 人工闸门 → 实测入库）。
4. L14 同实现多版本 A/B 回归与迭代曲线。
5. L15 高级剖析、L18 峰值带宽 / Roofline、L19 自定义算子契约 / HIP、L12 完整 FlashAttention。

## 文档

| 想了解什么 | 去哪看 |
|---|---|
| 大白话项目介绍、功能、工作流与使用说明 | [`docs/记录/通俗介绍与使用说明.md`](docs/记录/通俗介绍与使用说明.md) |
| 原始需求与已拍板决策 | [`docs/参考/原始需求.md`](docs/参考/原始需求.md) |
| 为什么这么定、代价与推翻判据 | [`docs/决策台账.md`](docs/决策台账.md) |
| 系统设计、契约与模块地图 | [`docs/设计方案.md`](docs/设计方案.md) |
| 开发流程、红线、DoD 与结项审查要求 | [`docs/执行手册.md`](docs/执行手册.md) |
| 现在做到哪了、下一步与遗留项 | [`docs/状态.md`](docs/状态.md) |
| 真实环境、运行证据与数据口径 | [`docs/记录/数据源手册.md`](docs/记录/数据源手册.md) |
| 阶段验收报告与 L7 结项审查 | [`docs/记录/验收报告/README.md`](docs/记录/验收报告/README.md) / [`结项审查-2026-12-17.md`](docs/记录/验收报告/结项审查-2026-12-17.md) |
| 功能总览 / 开发日志 / 经验固化 | [`docs/记录/功能总览.md`](docs/记录/功能总览.md) / [`开发日志`](docs/记录/开发日志.md) / [`经验固化`](docs/记录/经验固化.md) |
| 版本变更记录 | [`CHANGELOG.md`](CHANGELOG.md) |
| 贡献与提交规范 | [`CONTRIBUTING.md`](CONTRIBUTING.md) |
| 仓库内协作规约与常用命令 | [`CODEBUDDY.md`](CODEBUDDY.md) |

## 贡献

欢迎提交 Issue 和 Pull Request：

- **问题反馈**：请在 GitHub Issues 描述环境（GPU / SM / 驱动 / Python / PyTorch / Triton 版本）、复现命令、期望结果与实际结果；涉及算子数据请附 `run_id` 或错误摘要。
- **参与开发**：先读 [`CONTRIBUTING.md`](CONTRIBUTING.md) 与 [`CODEBUDDY.md`](CODEBUDDY.md)。改动后至少跑通 `CI=1 python3 tests/check_docs.py`、相关 pytest 测试与前端 `npm --prefix web test` / `build`。
- **提交纪律**：保持正确性门禁、append-only 记录、测试 / 分析分离、私有可见性过滤与失败保留等核心不变量；不编造命令、版本、指标或负责人确认；新增真实测量数据请同步证据与文档。
- 当前仓库未设置外部社区群组；问题、建议与使用反馈统一通过 GitHub Issues 跟踪。

## 许可证与声明

- 本项目采用 [Apache License 2.0](LICENSE)。
- **名称声明**：WarpGauge 与 `warpdotdev/Warp` 及 NVIDIA Warp / `warp-lang` 无关联。
- 项目用于测量与比较多种开源实现与基线；被接入的第三方实现（如 PyTorch、Triton、FlashAttention、CUTLASS、VeOmni 等）仍遵循各自许可证，本仓库不重新分发其代码。
- 感谢 PyTorch、Triton、FastAPI、React、Vite、TypeScript、Vitest、Playwright 等开源项目，以及所有参与讨论、验证与数据复核的人。
