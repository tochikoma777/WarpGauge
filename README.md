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
  <a href="#核心能力">核心能力</a> ·
  <a href="#工作原理">工作原理</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#文档">文档</a> ·
  <a href="#贡献">贡献</a>
</p>

</div>

---

做 LLM 算子优化，常遇到三个问题：**作者说很快，自己却复现不出来；同一份代码今天和明天差一大截；知道慢，却不知道慢在哪。**

WarpGauge 把「正确性门禁 → 固定协议计时 → 不可变记录 → 稳定复现分析 → 可视化与诊断」做成一条本地可复现的流水线。**先证明对不对，再证明快不快，最后让每个数字都有出处。**

## 为什么是 WarpGauge

| 你的困惑 | WarpGauge 的做法 |
|---|---|
| 作者声称的性能复现不出来 | 候选卡的声称值一律标 `unreproduced`，经人工闸门与隔离构建后，只测量该构建 |
| 同一份代码今天和明天差很多 | 固定 warmup / 样本数 / 轮次 / 顺序轮换，输出中位数、p95、离散度与置信区间 |
| 知道慢，却不知道慢在哪 | `cuda_events` / `nsys` / `ncu` 自动解析为诊断条目，剖析数字只进诊断区 |
| 图上的数字没有出处 | append-only `RunRecord` + 内容寻址产物 + 环境指纹，每个点可下钻到原始测量 |

## 核心能力

| 能力 | 说明 |
|---|---|
| 正确性先于性能 | 参考实现、分 dtype 容差、多输入分布、NaN/Inf、确定性、捷径检测；没过门禁不进排名 |
| 统一计时协议 | 固定 warmup / 样本 / 轮次 / 顺序轮换；中位数、p95、离散度与置信区间 |
| 完整测量血缘 | append-only `RunRecord` + 内容寻址产物 + 环境指纹；图表下钻到原始记录 |
| 测试与分析分离 | timing / timeline / profiling 三类记录分列，剖析数字不进验收对比表 |
| 人工闸门与私有隔离 | 候选需人工 `approved` 才能构建；private 默认不进公开导出与报告 |
| 可信可视化 | 图表自带问句、环境水印与失败点；Pareto / 对比 / 热力 / 稳定性 / 血缘；SVG 与 HTML 报告导出 |
| 源码实验闭环 | 草稿 → 修订 → 预览 → 评测 → 标注；修订不可变、预览非正式、评测需人工确认 |
| 多实现接入 | PyTorch / Triton / cuBLAS / CUTLASS CuTe DSL / 本地 CUDA 源码与预编译 `.so` |

## 工作原理

```text
配方 ──▶ 实现 ──▶ 正确性门禁 ──▶ 固定协议计时 ──▶ RunRecord（append-only）
                                                    ├─▶ 视图 / 图表
                                                    └─▶ 诊断报告 / 规则命中

候选卡 ──▶ 人工闸门 ──▶ 隔离构建 ──▶（只测该构建）
源码草稿 ──▶ 不可变修订 ──▶ 非正式预览 ──▶ 正式评测（人工确认） ──▶ 人工标注
```

未声明 dtype / shape 记 `skipped + reason`，不算通过；视图、图表与诊断均由记录派生，不回写原始记录。

## 界面预览

<p align="center">
  <img src="web/e2e/baselines/desktop-light-top.png" alt="WarpGauge 详细版界面" width="100%"/>
</p>

<p align="center"><sub>详细版：图表 / 诊断 / 候选 / 运行记录</sub></p>

<p align="center">
  <img src="web/e2e/baselines/stage16-simple-experiment.png" alt="WarpGauge 简洁版源码实验界面" width="100%"/>
</p>

<p align="center"><sub>简洁版（默认）：全宽单工作区，顶部切换「性能图表 / 源码实验」；此处展示源码实验视图（草稿 → 修订 → 预览 → 评测 → 标注）</sub></p>

> 默认进入简洁版；可用 `http://127.0.0.1:5173/?mode=detailed` 直接打开详细版。性能图表视图与更多深浅色、移动端、空态基线见 `web/e2e/baselines/`。

## 快速开始

**环境**：Python 3.11+ · Node.js 20 LTS · NVIDIA GPU（真实测量需要，文档校验与 CPU 测试不需要）

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install -e '.[dev]'
npm --prefix web ci

# GPU 测量依赖（RTX 5060 / sm_120 需 cu128 构建）
.venv/bin/python -m pip install torch --index-url https://download.pytorch.org/whl/cu128
```

```bash
# 1. 探测环境并跑一轮完整门禁 + 计时（数据写入 tmp/runs）
.venv/bin/warp-gauge probe
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs

# 2. 启动 API
.venv/bin/warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000

# 3. 另开终端启动前端，打开 http://127.0.0.1:5173
npm --prefix web run dev -- --host 127.0.0.1
```

```text
gate: passed
sample_count: 500
median_ms: 0.155200
p95_ms: 0.211181
```

> 单会话结果只证明协议链路；跨会话 / 跨机稳定性边界见 [`docs/状态.md`](docs/状态.md)。

## 工作流

**测量一个组件**：`recipe → 门禁 → 固定协议计时 → RunRecord / ChartSpec → 图表`

```bash
.venv/bin/warp-gauge run --recipe recipes/gemm_smoke.json --data tmp/runs
```

**接入新实现**：`候选卡 → 人工闸门 → 隔离构建 → 只测量该构建 → 入库`

```bash
.venv/bin/warp-gauge candidate submit --file <candidate.json> --data tmp/runs
.venv/bin/warp-gauge candidate decide --candidate-id <id> --decision approved --by <name> --data tmp/runs
.venv/bin/warp-gauge build --candidate-id <id> --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs --build-artifact <build_id>
```

**诊断一次慢运行**：`timing RunRecord → diagnose → DiagnosticReport / RuleHit → 诊断区`

```bash
.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json \
  --data tmp/runs --parent-run <run_id> --tool nsys
```

`--tool` 支持 `cuda_events` / `nsys` / `ncu`；工具缺失、权限不足、超时或解析失败保留 `not_available + reason`，不伪造成功。

**源码实验闭环**（预览始终非正式，正式评测需人工确认人）：

```bash
.venv/bin/warp-gauge revision save --impl-id <impl_id> --path silu.cu --file <edited.cu> --created-by <name> --data tmp/runs
WARP_GAUGE_CUDA_HOME=<cuda-12.8-prefix> .venv/bin/warp-gauge revision preview --revision-id <id> --recipe recipes/activation_smoke.json --data tmp/runs
WARP_GAUGE_CUDA_HOME=<cuda-12.8-prefix> .venv/bin/warp-gauge revision evaluate --revision-id <id> --recipe recipes/activation_smoke.json --approved-by <name> --data tmp/runs
.venv/bin/warp-gauge revision label --evaluation-id <id> --label positive_optimization --labeler <name> --reason "<理由>" --data tmp/runs
```

## 项目结构

| 路径 | 作用 |
|---|---|
| `src/warp_gauge/` | 契约 / 门禁 / 测量 / append-only 记录 / 视图 / 图表 / 诊断 / 检索 / 构建 / 修订与评测 / API / CLI |
| `web/` | React + Vite + TypeScript 可视化与 Playwright E2E |
| `recipes/` | 可复现实验配方 |
| `examples/local_cuda/` | 本地 CUDA 示例与受控构建脚本 |
| `tests/` | pytest 与零依赖文档校验 |
| `docs/` | 需求 / 决策 / 设计 / 状态 / 指南 / 验收报告 |

## 文档

| 主题 | 入口 |
|---|---|
| 通俗介绍与使用说明 | [`docs/指南/通俗介绍与使用说明.md`](docs/指南/通俗介绍与使用说明.md) |
| 需求 / 决策 / 设计 | [`原始需求`](docs/参考/原始需求.md) · [`决策台账`](docs/决策台账.md) · [`设计方案`](docs/设计方案.md) |
| 当前状态 / 遗留项 | [`docs/状态.md`](docs/状态.md) · [`结项审查`](docs/记录/验收报告/结项审查-2026-12-17.md) |
| 真实数据 / 验收报告 | [`数据源手册`](docs/记录/数据源手册.md) · [`验收报告`](docs/记录/验收报告/README.md) |
| UI 指南 / 常见问题 | [`UI 使用指南`](docs/指南/UI使用指南与常见问题.md) · [`L20 讨论记录`](docs/记录/UI/L20-讨论记录-2026-12-19.md) |
| 协作 / 规范 / 变更 | [`执行手册`](docs/执行手册.md) · [`CONTRIBUTING`](CONTRIBUTING.md) · [`CHANGELOG`](CHANGELOG.md) |

## 开发与测试

```bash
CI=1 python3 tests/check_docs.py       # 文档校验（零依赖）
.venv/bin/python -m pytest tests/ -q   # Python 测试
npm --prefix web test                  # 前端测试
npm --prefix web run build             # 前端类型检查与构建
npm --prefix web run test:e2e          # Playwright 浏览器级 E2E
```

单文件 / 单用例示例见 [`CODEBUDDY.md`](CODEBUDDY.md) §0。

## 贡献

欢迎通过 GitHub Issues / Pull Request 参与：

- **问题反馈**：附环境信息（GPU / SM / 驱动 / Python / PyTorch / Triton 版本）、复现命令、期望与实际结果；涉及测量数据请附 `run_id` 或错误摘要。
- **提交 PR**：先阅读 [`CONTRIBUTING.md`](CONTRIBUTING.md) 与 [`CODEBUDDY.md`](CODEBUDDY.md)，改动后至少通过文档校验、相关 pytest 与前端测试 / 构建。
- **适合上手**：文档勘误、测试补充、组件配方与前端可读性改进。
- **红线**：不跳过正确性门禁、不伪造版本 / 指标 / 构建结果、不静默删除失败记录、不泄露私有实现。

---

## 更多参考

<details>
<summary><b>支持的组件与实现</b></summary>

| 组件 | 协议 | 代表实现 / 基线 |
|---|---|---|
| Attention | `attention_warm_v1` | PyTorch SDPA、Triton、本地 CUDA / FlashAttention（forward-only，bf16，head_dim ≤ 64） |
| GEMM | `gemm_warm_v1` | Triton、cuBLAS、CUTLASS CuTe DSL、本地 CUDA 示例、外部固定 commit 候选 |
| 融合 GEMM | `fused_gemm_warm_v1` | Triton（bias + GELU tanh） |
| Norm | `norm_warm_v1` | Triton RMSNorm（eps = 1e-5） |
| RoPE | `rope_warm_v1` | Triton（split-half，base = 10000） |
| 激活 | `activation_warm_v1` | Triton SiLU、本地 CUDA SiLU 示例 |
| 采样 v1 / v2 | `sampling_warm_v1` / `sampling_v2_warm_v1` | Triton（确定性过滤 / seed 确定性逆 CDF one-hot） |
| KV cache | `kv_cache_warm_v1` | Triton（out-of-place 连续追加） |
| 量化 | `quant_gemm_warm_v1` | Triton（INT8 对称 per-tensor 动态 W8A8） |
| MoE | `moe_warm_v1` | Triton（top-k 路由 + 专家加权累加） |

</details>

<details>
<summary><b>代表性实测结果</b></summary>

| 场景 | 实现 | 结果 |
|---|---|---|
| Attention 多会话稳定性 | SDPA / Triton | 4 会话 / 2 日期，`stability_metric=available`，排序反转率 0.0，Spearman / Kendall 1.0 |
| GEMM（`gemm_base`，fp16） | Triton / cuBLAS / CUTLASS | `0.035552` / `0.024800` / `0.101920 ms` |
| 本地 CUDA 示例 | SiLU 源码 / 二进制 / GEMM | `0.011664` / `0.037488` / `0.011136 ms`（二进制模式 `binary_only_weaker`） |
| FlashAttention 受控版 | `local_cuda@1`（bf16） | 中位 `0.019952 ms`；fp16 门禁失败，未放宽阈值 |
| 内存与精度组 | KV cache / 量化 / MoE | `0.090240` / `0.276960` / `0.238608 ms` |
| 源码实验闭环 | 正式评测（bf16） | 门禁 passed，中位 `0.010448 ms`，标注 `positive_optimization` |

> 除多会话稳定性实验外，其余均为单会话协议冒烟，不构成跨机或跨组件排名。完整 ID、hash 与失败证据见 [`数据源手册`](docs/记录/数据源手册.md)。

</details>

<details>
<summary><b>只读 API 与可见性</b></summary>

`GET /health` · `/environment` · `/runs` · `/views` · `/charts` · `/diagnosis` · `/coverage` · `/candidates` · `/builds` · `/manifests` · `/sources` · `/revisions` · `/previews` · `/evaluations`

- 查询端点均为只读 `GET`；源码实验闭环提供显式 `POST /revisions`、`/revisions/{id}/preview`、`/revisions/{id}/evaluations`、`/evaluations/{id}/labels`。
- 私有实现默认按可见性过滤，显式 `include_private=true` 才可见；公开 SVG / HTML 报告始终过滤 private / closed。
- `/builds/{id}/log` 最多返回前 200,000 字符，不暴露源码或二进制。

</details>

<details>
<summary><b>常见问题</b></summary>

**没有 GPU 能运行什么？**
文档校验、CPU 相关 pytest 与前端测试；GPU 测试模块通过 `importorskip` 自动跳过。真实计时需要 NVIDIA GPU 与 PyTorch / Triton。

**为什么页面 / API 看不到本地 CUDA 的实现？**
本地 CUDA 候选默认 `visibility=private`，需显式带 `include_private=true`；公开 SVG / HTML 报告始终过滤 private / closed。

**草稿、修订、预览、评测与标注有什么区别？**
草稿只存在 `localStorage`；保存为修订后不可变、内容寻址且幂等；预览在独立沙盒运行，明确非正式且不写正式记录；评测需人工确认人并强制走门禁与固定协议计时；标注追加保存、未标注显示「待标注」。

**需要什么版本？如何更新视觉基线？**
Python 3.11，前端 Node.js 20 LTS；RTX 5060 / sm_120 用 PyTorch cu128 wheel，本地 CUDA 构建需隔离 CUDA ≥ 12.8。人工核对截图后用 `WG_UPDATE_BASELINES=1 npm --prefix web run test:e2e` 刷新基线；数据目录可用 `WG_E2E_*` 指定。

</details>

<details>
<summary><b>边界与路线图</b></summary>

**不做**：LLM 自动生成 kernel、模型训练、云端 SaaS、集成来源不明的实现、自动批准候选、伪造构建或测量结论。

**已知边界**：跨机稳定性、峰值带宽与真实 Roofline 未获得；FlashAttention 仅 forward-only / head_dim ≤ 64 / bf16；CUTLASS C++ 工具链未支持；本地 CUDA 首批仅支持 `attention` / `gemm` / `activation` 调用约定；通信 / 多卡因无真实环境登记遗留。

**后续方向**：阶段 16 源码实验闭环已收尾（tag `v0.14.0`），下一阶段方向待负责人确定。参考路线：容器 / 锁版 / 归档 / 双语 → 自动发现源 → 多版本 A/B → 高级剖析 → Roofline → 自定义算子 / HIP → 完整 FlashAttention。完整遗留清单见 [`docs/状态.md`](docs/状态.md) §8。

</details>

---

[Apache-2.0](LICENSE) · WarpGauge 与 `warpdotdev/Warp` 及 NVIDIA Warp / `warp-lang` 无关联。

感谢 PyTorch、Triton、FastAPI、React、Vite、TypeScript、Vitest、Playwright 等开源项目，以及被接入比较的 FlashAttention、CUTLASS、VeOmni 等实现（遵循各自许可证）。

<p align="center"><sub>问题与建议：<a href="https://github.com/tochikoma777/WarpGauge/issues">GitHub Issues</a></sub></p>
