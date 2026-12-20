<div align="center">

<h1>WarpGauge</h1>

<p><strong>A Trustworthy LLM Kernel Lab</strong><br/>
面向大模型算子的可信测量、对比与可视化实验台</p>

<p>
  <img src="https://img.shields.io/github/v/tag/tochikoma777/WarpGauge?style=flat-square&label=release&color=2563eb" alt="release"/>
  <img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" alt="license"/>
  <img src="https://img.shields.io/badge/python-3.11%2B-3776AB?style=flat-square&logo=python&logoColor=white" alt="python"/>
  <img src="https://img.shields.io/badge/node-20%20LTS-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white" alt="node"/>
  <img src="https://img.shields.io/badge/tests-pytest%20214%20%C2%B7%20vitest%2058-brightgreen?style=flat-square" alt="tests"/>
  <img src="https://img.shields.io/badge/coverage-pytest%2073%25%20%C2%B7%20vitest%2090.62%25-yellowgreen?style=flat-square" alt="coverage"/>
  <img src="https://img.shields.io/github/actions/workflow/status/tochikoma777/WarpGauge/pr-smoke.yml?style=flat-square&label=CI" alt="CI"/>
</p>

<p>
  <a href="#快速开始">快速开始</a> ·
  <a href="#核心特性">核心特性</a> ·
  <a href="#工作流">工作流</a> ·
  <a href="#文档">文档</a> ·
  <a href="#贡献">贡献</a>
</p>

</div>

---

做 LLM 算子优化时，最常遇到三个问题：**作者说很快，自己却复现不出来；同一份代码今天和明天差一大截；知道慢，却不知道慢在哪。**

WarpGauge 把「正确性门禁 → 固定协议计时 → 不可变记录 → 稳定复现分析 → 可视化与诊断」做成一条本地可复现的流水线。**先证明对不对，再证明快不快，最后让每个数字都有出处。**

## 核心特性

- **正确性先于性能**：参考实现、分 dtype 容差、多输入分布、NaN/Inf、确定性、捷径检测；没过门禁不进性能排名。
- **统一计时协议**：固定 warmup、样本数、轮次与顺序轮换；输出中位数、p95、离散度与置信区间。
- **完整测量血缘**：append-only `RunRecord` + 内容寻址产物 + 环境指纹；图上的点可下钻到原始测量。
- **测试与分析分离**：计时、时间线、深度剖析三类记录分列；`cuda_events` / `nsys` / `ncu` 自动解析，剖析数字只进诊断区。
- **人工闸门与私有隔离**：候选需人工 `approved` 才能构建；私有实现默认 `private`，不进公开导出与报告。
- **美且可信的可视化**：图表自带问句、环境参数/测量水印与失败点；Pareto 编号点与横轴缩放、显式 dtype 切换、热力图按实现拆分与 shape 定义、稳定性/血缘可定位高亮、可访问实现元数据详情、交互下钻、SVG 空图导出阻止与公开 HTML 报告导出。
- **多实现接入**：PyTorch / Triton / cuBLAS / CUTLASS CuTe DSL / 本地 CUDA C++ 源码与预编译 `.so`。
- **双模式与只读源码**：默认简洁版采用全宽单工作区（顶部切换「性能图表 / 源码实验」），一次只显示一个面板，避免左右重心失衡；源码实验视图可只读查看已注册源码，仅本地 CUDA 可在浏览器编辑草稿、不写回源码；性能图表视图提供单图表与 dtype 切换；头部可切详细版。只读 `/sources` 端点覆盖内置 adapter / 本地 CUDA / 外部构建快照并执行路径与可见性校验。
- **源码实验闭环**：浏览器草稿需人工确认后才保存为不可变、内容寻址的 Revision（幂等、不覆盖、记录 diff 与父基线）；调试预览在独立临时沙盒运行、明确标注非正式且不写正式 `RunRecord`/图表/导出；正式评测需填写人工确认人，复用受控构建、正确性门禁与固定协议计时并 append-only 写入 `RunRecord`（血缘回指 Revision）；人工标注（正优化/负优化/无优化/放弃/待定）追加保存，未标注显示「待标注」。简洁版默认只显示一条收起的「实验工具」状态栏，展开后按「修订/预览/评测/标注」分页，保持界面简洁与左右栏平衡。

## 界面预览

<p align="center">
  <img src="web/e2e/baselines/desktop-light-top.png" alt="WarpGauge 界面预览" width="100%"/>
</p>

<p align="center"><sub>真实证据渲染的本地界面 · 深浅色 / 移动端 / 空态与失败态基线见 <code>web/e2e/baselines/</code></sub></p>

<p align="center">
  <img src="web/e2e/baselines/simple-desktop-light.png" alt="WarpGauge 简洁版默认界面（左只读源码 / 右单图表仪表盘）" width="100%"/>
</p>

<p align="center"><sub>简洁版（默认）· 详细版见上方；更多深浅色/移动端基线见 <code>web/e2e/baselines/</code></sub></p>

> 默认进入简洁版；详细版保留原有完整页面与导出。可用 `http://127.0.0.1:5173/?mode=detailed` 直接打开详细版。

## 快速开始

**环境要求**：Python 3.11+ · Node.js 20 LTS · NVIDIA GPU（真实测量需要，文档校验与 CPU 测试不需要）

```bash
git clone https://github.com/tochikoma777/WarpGauge.git
cd WarpGauge

python3.11 -m venv .venv
.venv/bin/python -m pip install -e '.[dev]'

# GPU 测量依赖（RTX 5060 / sm_120 需 cu128 构建）
.venv/bin/python -m pip install torch --index-url https://download.pytorch.org/whl/cu128
npm --prefix web ci
```

> 可选：CUTLASS 基线安装 `.[cutlass]`；本地 CUDA 源码构建需设置 `WARP_GAUGE_CUDA_HOME` 指向含 `bin/nvcc` 且支持 `compute_120` 的 CUDA ≥ 12.8 前缀。

```bash
# 1. 探测环境并跑一轮完整门禁 + 计时（数据写入 tmp/runs）
.venv/bin/warp-gauge probe
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs

# 2. 启动 API（GET 只读查询 + 源码实验显式 POST：修订/预览/正式评测/标注）
.venv/bin/warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000

# 3. 另开终端启动前端，打开 http://127.0.0.1:5173
npm --prefix web run dev -- --host 127.0.0.1
```

源码实验闭环（本地 CUDA 源码；预览始终非正式，正式评测需人工确认人）：

```bash
# 保存不可变修订（幂等、内容寻址；不修改仓库源码）
.venv/bin/warp-gauge revision save --impl-id <impl_id> --path silu.cu --file <edited.cu> --created-by <name> --data tmp/runs
# 非正式调试预览（独立临时沙盒；不写正式 RunRecord/图表）
WARP_GAUGE_CUDA_HOME=$PWD/tmp/stage8-runs/l1/cuda128-conda .venv/bin/warp-gauge revision preview --revision-id <revision_id> --recipe recipes/activation_smoke.json --data tmp/runs
# 正式评测（人工填写确认人，不自动批准候选，强制门禁 + 固定协议计时）
WARP_GAUGE_CUDA_HOME=$PWD/tmp/stage8-runs/l1/cuda128-conda .venv/bin/warp-gauge revision evaluate --revision-id <revision_id> --recipe recipes/activation_smoke.json --approved-by <name> --data tmp/runs
# 人工标注（追加保存，最新标注生效并保留历史）
.venv/bin/warp-gauge revision label --evaluation-id <evaluation_id> --label positive_optimization --labeler <name> --reason "<理由>" --data tmp/runs
```

示例输出（节选，单会话协议冒烟）：

```text
gate: passed
adapter_version: sdpa_math_wrapper@1
run_id: 01a265a7-5157-72a1-9830-3b460943ceb9
sample_count: 500
round_count: 5
median_ms: 0.155200
p95_ms: 0.211181
```

单会话结果只证明协议链路；跨会话 / 跨机稳定性边界见 [`docs/状态.md`](docs/状态.md) 与文末[更多参考](#更多参考)。

## 工作流

### 1. 测量一个组件

`recipe → 正确性门禁 → 固定协议计时 → RunRecord / ChartSpec → 图表`

```bash
.venv/bin/warp-gauge run --recipe recipes/gemm_smoke.json --data tmp/runs
```

配方位于 `recipes/`，覆盖 Attention、GEMM、激活、Norm、RoPE、融合 GEMM、采样 v1/v2、KV cache、量化、MoE 与本地 CUDA 示例。`--no-gate` 会被拒绝，正确性门禁不可跳过。

### 2. 接入新实现

`候选卡 → 人工闸门 → 隔离构建 → 只测量该构建 → 入库`

```bash
.venv/bin/warp-gauge candidate submit --file <candidate.json> --data tmp/runs
.venv/bin/warp-gauge candidate decide --candidate-id <id> --decision approved --by <name> --data tmp/runs
.venv/bin/warp-gauge build --candidate-id <id> --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs --build-artifact <build_id>
```

本地 CUDA 示例见 [`examples/local_cuda/`](examples/local_cuda/)（SiLU / GEMM / FlashAttention forward-only 受控构建）。

### 3. 诊断一次慢运行

`timing RunRecord → diagnose → DiagnosticReport / RuleHit → 诊断区与复测引导`

```bash
.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json \
  --data tmp/runs --parent-run <run_id> --tool nsys
```

`--tool` 支持 `cuda_events` / `nsys` / `ncu`；工具缺失、权限不足、超时或解析失败保留 `not_available + reason`，不伪造成功。

## 文档

| 主题 | 入口 |
|---|---|
| 大白话介绍与完整使用说明 | [`docs/指南/通俗介绍与使用说明.md`](docs/指南/通俗介绍与使用说明.md) |
| 需求 / 决策 / 设计 | [`原始需求`](docs/参考/原始需求.md) · [`决策台账`](docs/决策台账.md) · [`设计方案`](docs/设计方案.md) |
| 当前状态 / 遗留项 | [`docs/状态.md`](docs/状态.md) · [`结项审查`](docs/记录/验收报告/结项审查-2026-12-17.md) |
| 真实数据 / 验收报告 | [`数据源手册`](docs/记录/数据源手册.md) · [`验收报告`](docs/记录/验收报告/README.md) |
| UI 使用指南 / 常见问题 | [`UI 使用指南与常见问题`](docs/指南/UI使用指南与常见问题.md) · [`UI 讨论记录（L20）`](docs/记录/UI/L20-讨论记录-2026-12-19.md) |
| 协作 / 规范 / 变更 | [`执行手册`](docs/执行手册.md) · [`CONTRIBUTING`](CONTRIBUTING.md) · [`CHANGELOG`](CHANGELOG.md) |

## 开发与测试

```bash
CI=1 python3 tests/check_docs.py       # 文档校验（零依赖）
.venv/bin/python -m pytest tests/ -q   # Python 测试
npm --prefix web test                  # 前端测试
npm --prefix web run build             # 前端类型检查与构建
npm --prefix web run test:e2e          # Playwright 浏览器级 E2E（需先准备 Chromium；缺系统库可用 WG_BROWSER_LIBS）
```

更多开发约定见 [`CONTRIBUTING.md`](CONTRIBUTING.md) 与 [`CODEBUDDY.md`](CODEBUDDY.md)。

## 贡献

欢迎通过 GitHub Issues / Pull Request 参与：

- **问题反馈**：请附环境信息（GPU / SM / 驱动 / Python / PyTorch / Triton 版本）、复现命令、期望结果与实际结果；涉及测量数据请附 `run_id` 或错误摘要。
- **提交 PR**：先阅读 [`CONTRIBUTING.md`](CONTRIBUTING.md) 与 [`CODEBUDDY.md`](CODEBUDDY.md)，改动后至少通过文档校验、相关 pytest 与前端测试 / 构建。
- **适合上手**：文档勘误、测试补充、组件配方与前端可读性改进；具体可从 GitHub Issues 中挑选。
- **红线**：不跳过正确性门禁、不伪造版本 / 指标 / 构建结果、不静默删除失败记录、不泄露私有实现。

---

## 更多参考

<details>
<summary><b>架构与设计</b></summary>

<br/>

```text
src/warp_gauge/        契约 / 门禁 / 测量 / append-only 记录 / 视图 / 图表 / 诊断 / 检索 / 构建 / 修订与预览评测 / API / CLI
  adapters/            Triton / cuBLAS / 本地 CUDA 适配器
web/                   React + Vite + TypeScript 可视化与 Playwright E2E
recipes/               可复现实验配方
examples/local_cuda/   本地 CUDA 示例与 FlashAttention 受控构建脚本
tests/                 pytest 与零依赖文档校验
docs/                  需求 / 决策 / 设计 / 状态 / 数据源 / 验收报告
```

**核心不变量**

- 正确性门禁不可跳过；未声明 dtype / shape 记 `skipped + reason`，不算通过。
- `RunRecord` append-only；ViewMetric / ChartSpec / DiagnosticReport 由记录派生，不回写原始记录。
- timing / timeline / profiling 三类运行分列，剖析数字不进入验收对比表。
- private / closed 默认不进公开列表、公开导出与公开报告；失败 / 中断 / 拒绝记录保留原因。
- 作者声称值只作候选卡元数据并强制标 `unreproduced`；候选必须经人工 `approved` 才能构建。
- 源码修订不可变且内容寻址；调试预览明确非正式且不写正式记录；正式评测需人工确认人并强制走门禁与计时；人工标注追加保存、未标注显示「待标注」。

完整契约与模块说明见 [`docs/设计方案.md`](docs/设计方案.md)。

</details>

<details>
<summary><b>支持的组件与实现</b></summary>

<br/>

| 组件 | 协议 | 代表实现 / 基线 |
|---|---|---|
| Attention | `attention_warm_v1` | PyTorch SDPA、Triton、本地 CUDA / FlashAttention（forward-only，bf16，head_dim ≤ 64） |
| GEMM | `gemm_warm_v1` | Triton、cuBLAS、CUTLASS CuTe DSL、本地 CUDA 示例、外部固定 commit 候选 |
| 融合 GEMM | `fused_gemm_warm_v1` | Triton（bias + GELU tanh） |
| Norm | `norm_warm_v1` | Triton RMSNorm（eps = 1e-5） |
| RoPE | `rope_warm_v1` | Triton（split-half，base = 10000） |
| 激活 | `activation_warm_v1` | Triton SiLU、本地 CUDA SiLU 示例 |
| 采样 v1 | `sampling_warm_v1` | Triton（确定性 temperature / top-k / top-p 过滤） |
| 采样 v2 | `sampling_v2_warm_v1` | Triton（seed 确定性 uniforms，逆 CDF one-hot） |
| KV cache | `kv_cache_warm_v1` | Triton（out-of-place 连续追加） |
| 量化 | `quant_gemm_warm_v1` | Triton（INT8 对称 per-tensor 动态 W8A8） |
| MoE | `moe_warm_v1` | Triton（top-k 路由 + 专家加权累加） |

</details>

<details>
<summary><b>代表性实测结果</b></summary>

<br/>

| 场景 | 实现 | 结果 |
|---|---|---|
| Attention 多会话稳定性 | SDPA / Triton | 4 会话 / 2 日期，`stability_metric=available`，排序反转率 0.0，Spearman / Kendall 1.0 |
| GEMM（`gemm_base`，fp32） | Triton / cuBLAS | 构建产物中位 `0.062672 ms`；同版本基线对比 `0.060192` vs `0.047120 ms` |
| GEMM（`gemm_base`，fp16） | Triton / cuBLAS / CUTLASS | `0.035552` / `0.024800` / `0.101920 ms`（CUTLASS 含 CuTe DSL 包装层开销） |
| 本地 CUDA 示例 | SiLU 源码 / 二进制 / GEMM | `0.011664` / `0.037488` / `0.011136 ms`（二进制模式 `binary_only_weaker`） |
| FlashAttention 受控版 | `local_cuda@1`（bf16） | 中位 `0.019952 ms`；fp16 在 `mha_base / large_magnitude` 门禁失败，未放宽阈值 |
| 内存与精度组 | KV cache / 量化 / MoE | `0.090240` / `0.276960` / `0.238608 ms` |
| 采样 | sampling v2 / v1 回归 | `0.049888` / `0.026736 ms` |

> 除多会话稳定性实验外，其余均为单会话协议冒烟，不构成跨机或跨组件排名。完整 ID、hash 与失败证据见 [`数据源手册`](docs/记录/数据源手册.md)。

</details>

<details>
<summary><b>只读 API</b></summary>

<br/>

`GET /health` · `/environment` · `/runs` · `/runs/{run_id}` · `/views` · `/charts` · `/charts/{chart_id}` · `/diagnosis` · `/diagnosis/{diag_id}` · `/coverage` · `/candidates` · `/candidates/{candidate_id}` · `/builds` · `/builds/{build_artifact_id}` · `/builds/{build_artifact_id}/log` · `/manifests` · `/manifests/{impl_id}` · `/sources` · `/revisions` · `/previews` · `/evaluations` · `/evaluations/{id}/labels`

- 查询端点均为只读 `GET`；源码实验闭环提供显式 `POST /revisions`、`/revisions/{id}/preview`、`/revisions/{id}/evaluations`、`/evaluations/{id}/labels`（均沿用可见性过滤，preview 始终非正式）。
- 私有实现默认按可见性过滤，显式 `include_private=true` 才可见；修订/预览/评测/标注不写回仓库源码。
- `/builds/{id}/log` 最多返回前 200,000 字符，不暴露源码或二进制。
- 公开 SVG 与公开 HTML 报告始终过滤 private / closed 内容。

</details>

<details>
<summary><b>常见问题</b></summary>

<br/>

**为什么页面 / API 看不到本地 CUDA 的候选、构建或运行？**
本地 CUDA 候选默认 `visibility=private`。API 查询需显式带 `include_private=true`（页面本地视图同理）；公开 SVG / HTML 报告始终过滤 private / closed。

**没有 GPU 能运行什么？**
可以运行文档校验（`CI=1 python3 tests/check_docs.py`）、CPU 相关 pytest 与前端测试；GPU 相关测试模块通过 `importorskip` 自动跳过。`warp-gauge run` 的真实计时需要 NVIDIA GPU 与 PyTorch / Triton。

**为什么 FlashAttention fp16 没有结果？**
fp16 在 `mha_base / large_magnitude` 门禁失败（`max_abs_diff=0.0078125`），未放宽容差，最终 manifest 仅声明 bf16；失败证据保留在数据源手册与本地数据目录。

**需要什么 CUDA / Node 版本？**
Python 3.11；前端使用 Node.js 20 LTS（当前实测环境也为 Node 18.19.1）；RTX 5060 / sm_120 使用 PyTorch cu128 wheel；本地 CUDA 源码构建需要隔离 CUDA ≥ 12.8（`WARP_GAUGE_CUDA_HOME`），系统 `nvcc 12.4` 不支持 sm_120。

**数据存在哪里？如何更新视觉回归基线？**
运行数据默认写入 `--data` 指定目录（如 `tmp/runs`），`tmp/` 被 git 忽略；截图基线在 `web/e2e/baselines/`（21 张：16 详细 + 4 简洁 + 1 阶段 16）。人工核对截图后，可用 `WG_UPDATE_BASELINES=1 npm --prefix web run test:e2e` 更新基线；`WG_E2E_DATA` / `WG_E2E_PUBLIC_DATA` / `WG_E2E_DIAG_DATA` 可指定主流程 / 公开报告流 / 诊断流的真实数据目录，`WG_E2E_WORK_DATA` 指定主流程/简洁版的可写工作数据副本（默认从 `WG_E2E_DATA` 复制，不写历史证据），`WG_E2E_EXPECT_REAL_BUILD=1` 断言阶段 16 真实构建/预览/评测成功，`WG_E2E_EVIDENCE` 指定新证据目录（不覆盖历史证据），`WG_BROWSER_LIBS` 可注入 Chromium 运行库目录；视觉回归按像素容差比较（可用 `WG_VISUAL_TOLERANCE` 覆盖，默认 0.003）。全为 private/closed 的图表点击公开导出会阻止并提示，不导出只剩坐标轴的空图。

**源码草稿、修订、预览、正式评测与标注有什么区别？**
浏览器草稿只存在 `localStorage`，未写回源码；点击「保存为修订」并确认后才生成不可变、内容寻址、幂等的 Revision（不覆盖旧修订）。调试预览在独立临时沙盒/子进程执行，显式标注 `formal=false` / `non_formal=true` / `not_recorded=true`，不写入正式 `RunRecord`、图表或导出；不可用/失败/超时保留真实原因。正式评测必须填写人工确认人（不自动批准候选、不跳过门禁），复用受控构建、正确性门禁与固定协议计时，append-only 写入 `RunRecord` 且血缘回指 Revision；同一修订重跑追加新记录。人工标注仅对成功的正式评测追加记录，未标注显示「待标注」。

</details>

<details>
<summary><b>边界与路线图</b></summary>

<br/>

**不做**：LLM 自动生成 kernel、模型训练、云端 SaaS、集成来源不明的实现、自动批准候选、把作者声称值写进结论、伪造构建或安装结果。

**已知边界**

- 跨机稳定性、峰值带宽与真实 Roofline 未获得；单机多会话不包装成跨机结论。
- FlashAttention 仅 forward-only / head_dim ≤ 64 / bf16；fp16 门禁失败未放宽；backward 等完整能力未构建。
- CUTLASS C++ 工具链未支持（基线走 CuTe DSL `4.9.0`）；本地 CUDA 源码构建需隔离 CUDA ≥ 12.8。
- KV cache 仅 out-of-place；量化仅 INT8 对称 per-tensor 动态 W8A8；MoE 无容量丢弃；采样 v2 仅确定性逆 CDF one-hot。
- 外部快照构建不执行上游脚本；本地 CUDA 仅支持 `attention` / `gemm` / `activation` 调用约定；自定义算子通用契约与 HIP 未实现；通信 / 多卡无真实单卡环境，登记遗留。

**后续路线**

阶段 16 源码实验闭环已收尾（tag `v0.14.0`），下一阶段任务卡未创建（待负责人确定方向）；后续路线参考：`L16` 容器 / 锁版 / 归档 / 双语 → `L13` 自动发现源 → `L14` 多版本 A/B → `L15` 高级剖析 → `L18` Roofline → `L19` 自定义算子 / HIP → `L12` 完整 FlashAttention。当前状态与完整遗留清单见 [`docs/状态.md`](docs/状态.md) §8。

</details>

---

## 许可证与声明

[Apache-2.0](LICENSE) · WarpGauge 与 `warpdotdev/Warp` 及 NVIDIA Warp / `warp-lang` 无关联。

感谢 PyTorch、Triton、FastAPI、React、Vite、TypeScript、Vitest、Playwright 等开源项目，以及被接入比较的 FlashAttention、CUTLASS、VeOmni 等实现（遵循各自许可证）。

<p align="center"><sub>问题与建议：<a href="https://github.com/tochikoma777/WarpGauge/issues">GitHub Issues</a></sub></p>
