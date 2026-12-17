<div align="center">

<h1>WarpGauge</h1>

<p><strong>A Trustworthy LLM Kernel Lab</strong><br/>
面向大模型算子的可信测量、对比与可视化实验台</p>

<p>
  <img src="https://img.shields.io/github/v/tag/tochikoma777/WarpGauge?style=flat-square&label=release&color=2563eb" alt="release"/>
  <img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" alt="license"/>
  <img src="https://img.shields.io/badge/python-3.11%2B-3776AB?style=flat-square&logo=python&logoColor=white" alt="python"/>
  <img src="https://img.shields.io/badge/node-20%20LTS-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white" alt="node"/>
  <img src="https://img.shields.io/badge/tests-pytest%20190%20%C2%B7%20vitest%2019-brightgreen?style=flat-square" alt="tests"/>
  <img src="https://img.shields.io/github/actions/workflow/status/tochikoma777/WarpGauge/pr-smoke.yml?style=flat-square&label=CI" alt="CI"/>
</p>

<p>
  <a href="#快速开始">快速开始</a> ·
  <a href="#核心特性">核心特性</a> ·
  <a href="#工作流">工作流</a> ·
  <a href="#文档">文档</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a>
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
- **美且可信的可视化**：图表自带问句、测量条件水印与失败点；支持深浅色、响应式、交互下钻、SVG 与公开 HTML 报告导出。
- **多实现接入**：PyTorch / Triton / cuBLAS / CUTLASS CuTe DSL / 本地 CUDA C++ 源码与预编译 `.so`。

## 界面预览

<p align="center">
  <img src="web/e2e/baselines/desktop-light-top.png" alt="WarpGauge 界面预览" width="100%"/>
</p>

<p align="center"><sub>真实证据渲染的本地界面 · 深浅色 / 移动端 / 空态与失败态基线见 <code>web/e2e/baselines/</code></sub></p>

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

# 2. 启动只读 API
.venv/bin/warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000

# 3. 另开终端启动前端，打开 http://127.0.0.1:5173
npm --prefix web run dev -- --host 127.0.0.1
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
| 大白话介绍与完整使用说明 | [`docs/记录/通俗介绍与使用说明.md`](docs/记录/通俗介绍与使用说明.md) |
| 需求 / 决策 / 设计 | [`原始需求`](docs/参考/原始需求.md) · [`决策台账`](docs/决策台账.md) · [`设计方案`](docs/设计方案.md) |
| 当前状态 / 遗留项 | [`docs/状态.md`](docs/状态.md) · [`结项审查`](docs/记录/验收报告/结项审查-2026-12-17.md) |
| 真实数据 / 验收报告 | [`数据源手册`](docs/记录/数据源手册.md) · [`验收报告`](docs/记录/验收报告/README.md) |
| 协作 / 规范 / 变更 | [`执行手册`](docs/执行手册.md) · [`CONTRIBUTING`](CONTRIBUTING.md) · [`CHANGELOG`](CHANGELOG.md) |

## 开发与测试

```bash
CI=1 python3 tests/check_docs.py       # 文档校验（零依赖）
.venv/bin/python -m pytest tests/ -q   # Python 测试
npm --prefix web test                  # 前端测试
npm --prefix web run build             # 前端类型检查与构建
npm --prefix web run test:e2e          # Playwright 浏览器级 E2E（需先准备 Chromium）
```

更多开发约定见 [`CONTRIBUTING.md`](CONTRIBUTING.md) 与 [`CODEBUDDY.md`](CODEBUDDY.md)。

---

## 更多参考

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

`GET /health` · `/environment` · `/runs` · `/runs/{run_id}` · `/views` · `/charts` · `/charts/{chart_id}` · `/diagnosis` · `/diagnosis/{diag_id}` · `/coverage` · `/candidates` · `/candidates/{candidate_id}` · `/builds` · `/builds/{build_artifact_id}` · `/builds/{build_artifact_id}/log` · `/manifests` · `/manifests/{impl_id}`

- 全部只读 `GET`；私有实现默认按可见性过滤，显式 `include_private=true` 才可见。
- `/builds/{id}/log` 最多返回前 200,000 字符，不暴露源码或二进制。
- 公开 SVG 与公开 HTML 报告始终过滤 private / closed 内容。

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

`L20` UI 进一步优化 → `L16` 容器 / 锁版 / 归档 / 双语 → `L13` 自动发现源 → `L14` 多版本 A/B → `L15` 高级剖析 → `L18` Roofline → `L19` 自定义算子 / HIP → `L12` 完整 FlashAttention。当前状态与完整遗留清单见 [`docs/状态.md`](docs/状态.md) §8。

</details>

---

## 许可证与声明

[Apache-2.0](LICENSE) · WarpGauge 与 `warpdotdev/Warp` 及 NVIDIA Warp / `warp-lang` 无关联。

<p align="center"><sub>问题与建议：<a href="https://github.com/tochikoma777/WarpGauge/issues">GitHub Issues</a></sub></p>
