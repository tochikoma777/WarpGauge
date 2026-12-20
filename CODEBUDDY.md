# CODEBUDDY.md

This file provides guidance to CodeBuddy Code when working with code in this repository.

> **权威与覆盖警示**：本文件是仓库权威规约；`/init` 重新生成时不得整文件覆盖（若被覆盖导致关键规约丢失，按 `docs/状态.md` + `docs/执行手册.md` 重建）。阶段进入流程为 `/clear` → `/init` → `/start`（`/clear` + `/init` 后由负责人输入 `/start`，见 `.codebuddy/commands/start.md`）。

> **文件名**：CODEBUDDY.md（固定，不带版本号）
> **当前版本**：v0.41 · **对应 tag**：`v0.14.0` · **生成日期**：2026-12-20
> **维护方**：Agent · **上游文档**：执行手册 · 设计方案
> **标注约定**：已定 · 待实测 · 已否决 · `—` 空态
> **本文档唯一回答的问题**：在这个仓库里干活要守什么

**目录**：§0 常用命令 · §1 仓库定位 · §2 权威顺序与冲突 · §3 红线 · §4 模块地图与改哪跑什么 · §5 每阶段收尾 · §6 文档体系 · §7 当前空态与阶段事实

## 0. 常用命令

| 目的 | 命令 |
|---|---|
| 恢复状态并开工 | `/start`（`.codebuddy/commands/start.md`） |
| 阶段收尾 | `/end`（`.codebuddy/commands/end.md`） |
| 保存源码修订（不可变/幂等） | `.venv/bin/warp-gauge revision save --impl-id <id> --path silu.cu --file <edited.cu> --created-by <name> --data tmp/runs` |
| 非正式调试预览（沙盒） | `WARP_GAUGE_CUDA_HOME=<cuda-12.8-prefix> .venv/bin/warp-gauge revision preview --revision-id <id> --recipe recipes/activation_smoke.json --data tmp/runs` |
| 正式评测（人工确认人） | `WARP_GAUGE_CUDA_HOME=<cuda-12.8-prefix> .venv/bin/warp-gauge revision evaluate --revision-id <id> --recipe recipes/activation_smoke.json --approved-by <name> --data tmp/runs` |
| 人工标注（追加） | `.venv/bin/warp-gauge revision label --evaluation-id <id> --label positive_optimization --labeler <name> --reason "<理由>" --data tmp/runs` |
| 列出源码修订 | `.venv/bin/warp-gauge revision list [--component <component>] [--include-private] --data tmp/runs` |
| 列出评测记录 | `.venv/bin/warp-gauge revision evaluations [--include-private] --data tmp/runs` |
| 一次性装好运行 + 测试依赖 | `python3.11 -m venv .venv && .venv/bin/python -m pip install -e '.[dev]'` |
| 只补测试依赖 | `.venv/bin/python -m pip install -e '.[dev]'` |
| 跑全部测试（本地完整） | `.venv/bin/python -m pytest tests/ -q`（需两个未入库输入件存在） |
| 跑全部测试（新鲜 clone / CI） | `CI=1 python -m pytest tests/ -q`（跳过未入库输入件） |
| 跑单个测试文件 | `.venv/bin/python -m pytest tests/test_docs.py -q` |
| 跑单个测试 | `.venv/bin/python -m pytest tests/test_docs.py::test_bootstrap_docs_complete -q` |
| Python 覆盖率 | `.venv/bin/python -m pytest --cov=warp_gauge --cov-report=term-missing tests/ -q` |
| 文档校验（零依赖，本地完整） | `python tests/check_docs.py` |
| 复现 CI 文档校验 | `CI=1 python tests/check_docs.py` |
| GPU 依赖（RTX 5060 / sm_120） | `.venv/bin/python -m pip install torch --index-url https://download.pytorch.org/whl/cu128` |
| CUTLASS 基线依赖（CuTe DSL，固定 4.9.0） | `.venv/bin/python -m pip install -e '.[cutlass]'`（不依赖系统 nvcc；系统 nvcc 12.4 不支持 sm_120） |
| 环境探测 | `.venv/bin/warp-gauge probe`（`--json` 输出 JSON） |
| 只读源码清单 API | `curl 'http://127.0.0.1:8000/sources?component=attention&include_private=true'`（覆盖内置 adapter / 本地 CUDA 快照 / 外部构建快照；返回可用性、原因、文件列表与可编辑标识） |
| 只读源码文件 API | `curl 'http://127.0.0.1:8000/sources/<impl_id>/file?path=<relative_path>&include_private=true'`（安全相对路径；private/closed 过滤；无写接口） |
| 界面模式 URL | 默认简洁版；`http://127.0.0.1:5173/?mode=detailed` 回详细版，`?mode=simple` 强制简洁版；选择持久化到 `localStorage`（键 `wg-view-mode`） |
| 单会话真实运行（Attention） | `.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs` |
| 单会话真实运行（Attention fp16） | `.venv/bin/warp-gauge run --recipe recipes/attention_fp16_smoke.json --data tmp/runs` |
| 单会话真实运行（GEMM） | `.venv/bin/warp-gauge run --recipe recipes/gemm_smoke.json --data tmp/runs` |
| 单会话真实运行（GEMM fp16 / 外部候选） | `.venv/bin/warp-gauge run --recipe recipes/gemm_fp16_smoke.json --data tmp/runs`；外部固定 commit 候选用 `recipes/gemm_external_smoke.json` |
| 基线对比（Triton + cuBLAS） | `.venv/bin/warp-gauge run --recipe recipes/gemm_baseline_compare.json --data tmp/runs`（fp32）；fp16 用 `recipes/gemm_fp16_compare.json` |
| 单会话真实运行（五组件） | `.venv/bin/warp-gauge run --recipe recipes/{activation,norm,rope,fused_gemm,sampling}_smoke.json --data tmp/runs`（逐个执行） |
| 单会话真实运行（采样 v2） | `.venv/bin/warp-gauge run --recipe recipes/sampling_v2_smoke.json --data tmp/runs` |
| 单会话真实运行（内存与精度组） | `.venv/bin/warp-gauge run --recipe recipes/{kv_cache,quantization,moe}_smoke.json --data tmp/runs`（逐个执行） |
| 诊断运行（timeline） | `.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool cuda_events`（默认 `--iterations 100 --warmup 25`） |
| 诊断运行（Nsight 自动接入） | `.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool nsys`（`ncu` 同理；自动调用 PATH 或 `~/.local/bin` CLI，解析真实输出；缺失 / 权限 / 超时 / 解析失败记 `not_available + reason`） |
| 提交候选卡 | `.venv/bin/warp-gauge candidate submit --file <candidate.json> --data tmp/runs` |
| 记录人工闸门 | `.venv/bin/warp-gauge candidate decide --candidate-id <id> --decision approved --by <name> --data tmp/runs`；`--decision` 接受 `pending` / `approved` / `rejected`，`rejected` 必须带 `--reason` |
| 隔离构建（仅 approved） | `.venv/bin/warp-gauge build --candidate-id <id> --data tmp/runs` |
| 本地 CUDA 源码构建（隔离 CUDA 12.8） | `WARP_GAUGE_CUDA_HOME=<cuda-12.8-prefix> .venv/bin/warp-gauge build --candidate-id <id> --data tmp/runs`（候选见 `examples/local_cuda/silu_candidate.json` / `gemm_candidate.json`；默认 private，需先人工批准） |
| 本地 CUDA 预编译 `.so` 接入 | 候选 `extensions.local_cuda.mode=binary`，填 `binary_path` 与可选 `binary_sha256`，登记 hash / ELF / PyInit / 冒烟验证；可复现性标 `binary_only_weaker` |
| 本地 CUDA 示例运行 | `.venv/bin/warp-gauge run --recipe recipes/activation_smoke.json --data tmp/runs --build-artifact <id>` / `recipes/local_cuda_gemm_smoke.json` |
| 只测量构建产物 | `.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs --build-artifact <build_id>`（FlashAttention forward-only 用 `recipes/attention_bf16_smoke.json`） |
| FlashAttention 受控源码准备 | `python examples/local_cuda/prepare_flash_attention_forward.py <flash_attn-2.8.3.post2.tar.gz> tmp/stage9-runs/flash-forward-src`；候选 `examples/local_cuda/flash_attention_forward_candidate.json` |
| Nsight 工具版本 | `nsys --version` / `ncu --version`；采集示例与 Windows 计数器权限见 `docs/记录/数据源手册.md` §3.3 |
| 只读 API | `.venv/bin/warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000` |
| 候选 / 构建 API | `curl 'http://127.0.0.1:8000/candidates?include_private=true'`；`/builds` 同理 |
| 前端依赖 | `npm --prefix web ci`（要求 Node.js 20 LTS；README FAQ 记录实测环境也可用 Node 18.19.1；React 18 / Vite 5 / Vitest 2 / TypeScript 5.5） |
| 组件覆盖地图 API | `curl 'http://127.0.0.1:8000/coverage?include_private=true'`（只读；含全部组件覆盖 / 仅失败 / 未运行） |
| 前端开发 / 测试 / 构建 | `npm --prefix web run dev -- --host 127.0.0.1`；`npm --prefix web test`（脚本即 `vitest run`，含覆盖地图 / 规则引导 / 本地 CUDA 展示 / 公开报告）；`npm --prefix web run build`（含 `tsc --noEmit`） |
| 前端单文件测试 / 单用例 | `npm --prefix web test -- src/format.test.ts`；`npm --prefix web test -- src/App.test.tsx -t "<name>"` |
| 前端覆盖率 | `npm --prefix web run coverage` |
| 前端预览构建产物 | `npm --prefix web run preview` |
| 浏览器级 E2E（Playwright） | `npm --prefix web run test:e2e`（需 Chromium；先起 API `serve --port 8000` + Vite `dev --port 5173`，脚本自动拉起/关闭并按需切换真实数据；默认数据目录与 `WG_E2E_*` / `WG_CHROMIUM_PATH` / `WG_BROWSER_LIBS` 见 §4.5；截图/视觉回归基线在 `web/e2e/baselines/`，新证据默认在 `tmp/stage14-evidence/browser/`，可用 `WG_E2E_EVIDENCE` 覆盖） |
| 刷新视觉回归基线 | `WG_UPDATE_BASELINES=1 npm --prefix web run test:e2e`（仅人工核对截图后执行；Canvas 逐像素容差默认 0.003，可用 `WG_VISUAL_TOLERANCE` 覆盖） |
| 平台 lint / 诊断 | `—（lint 与诊断未实现，不得编造）` |

**依赖口径**：Python 需 3.11（`pyproject.toml` 要求 `>=3.11,<4`）；`-e '.[dev]'` 会装好运行时依赖与 `pytest` / `httpx` / `pytest-cov`；`torch` / `triton` 属 `[gpu]`，CI 不装，相关测试模块靠 `pytest.importorskip` 跳过。本地真实测量需 `-e '.[gpu]'`；RTX 5060（sm_120）用上面的 cu128 index 装 torch，Linux x86_64 下 triton 通常随 torch wheel 带入，缺失时用 `.[gpu]` 补装。CUTLASS 基线用 `.[cutlass]`（`nvidia-cutlass-dsl==4.9.0`）；系统 `nvcc` 12.4 不支持 sm_120，PyTorch/Triton 不依赖它，C++ CUTLASS 未支持。前端命令要求 Node.js 20 LTS（README FAQ 记录实测环境也可用 Node 18.19.1）。本地 CUDA 源码构建另需隔离 CUDA >=12.8 工具链（`WARP_GAUGE_CUDA_HOME` 指向含 `bin/nvcc` 且支持 `compute_120` 的前缀，阶段 9 实测 `tmp/stage8-runs/l1/cuda128-conda`，`nvcc` 12.8.93）；预编译 `.so` 模式不调用 nvcc，但仍需当前 torch/Python ABI 与 CUDA 可加载。

**路径与版本口径**：CLI 的 `--data` 默认 `tmp/runs`（`cli.py:43`，`tmp/` 已被忽略），省略时写到该目录；`pyproject.toml` 包版本恒为 `0.0.0`，阶段版本只看 git tag（当前最新 tag `v0.14.0`，阶段 16 已收尾），不要从包版本判断阶段；当前阶段、遗留项与优先级以 `docs/状态.md` 为唯一权威。

**全新 clone 首跑**：建 venv 并装 `.[dev]` → `CI=1 python tests/check_docs.py` → `CI=1 python -m pytest tests/ -q`。无 torch 时正确性 / 测量模块自动跳过，其余应全绿；本地完整文档校验（不带 `CI=1`）要求两个未入库输入件存在，只由负责人执行。

**`/start` 纪律**：先读 `docs/状态.md` 全文 → `CODEBUDDY.md` → 当前任务卡 §0 点名章节；禁止全量读长文档，经验库只按章节查。卡内阶段与状态不一致、无未完成任务卡、最大卡标「挂起」、或卡内引用缺失 → 停下上报，不自行开工。阶段 14 L20 UI 深度再优化已收尾（2026-12-19，tag `v0.12.0`，代码提交 `ba25e08`，含 3 轮审查反馈修复）；阶段 15 UI 双模式与简洁版已收尾（2026-12-20，tag `v0.13.0`，代码/测试提交 `76b8fdd` / `86d6706`；验收报告 `docs/记录/验收报告/阶段15-—-2026-12-20.md`）；阶段 16 源码实验闭环已收尾（tag `v0.14.0`，代码/测试提交 `746349f` / `a140af0`；验收报告在 `docs/记录/验收报告/阶段16-—-2026-12-20.md`；下一阶段任务卡未创建）；`L20` 保持未关闭（需负责人确认）；不得自行 `/end` 或开始阶段 17。

## 1. 这个仓库是什么

WarpGauge 是**可信 LLM 算子实验台**：按 LLM 组件枚举实现，先过正确性门禁，再按固定协议计时，记录不可变 RunRecord，并可视化测量血缘、失败点与诊断证据。

**架构骨架**：L0 发现与输入 → L1 构建与隔离 → L2 正确性门禁 → L3 测量 → L4 记录与血缘 → L5 诊断与分析 → L6 视图与导出。

**三核心契约**：`ImplementationManifest`（内容寻址）· `RunRecord`（不可变真值）· `ViewMetric`（派生只读）。字段见 `docs/设计方案.md` §3。跨契约校验失败统一抛 `ContractError`（`{code, field, message}`），测试按该结构断言。

> **命名声明**：WarpGauge 与 `warpdotdev/Warp`（终端 / agentic 开发环境）及 NVIDIA Warp / `warp-lang`（GPU 仿真与 kernel 框架）**无关联**。

**当前可执行链路**：`candidate submit` → GateDecision（人工 `approved` / `rejected`）→ `build`（固定 commit 快照 + 产物 hash + builder digest；支持本地源码、外部 GitHub 固定 commit tarball/按文件快照、本地 CUDA 源码受控构建与预编译 `.so` 二进制注册）→ `run --build-artifact` 正确性门禁（按 manifest `dtype_support` / `shape_constraints` 记 `skipped + reason`）→ 组件固定协议计时（`attention_warm_v1` / `gemm_warm_v1` / `activation_warm_v1` / `norm_warm_v1` / `rope_warm_v1` / `fused_gemm_warm_v1` / `sampling_warm_v1` / `sampling_v2_warm_v1` / `kv_cache_warm_v1` / `quant_gemm_warm_v1` / `moe_warm_v1`）→ append-only RunRecord → ViewMetric / 稳定性派生 → ChartSpec → 只读 API（`/health` `/environment` `/runs` `/views` `/charts` `/diagnosis` `/manifests` `/candidates` `/builds` 含 `/builds/{id}/log` `/coverage`，完整路由见 §4.2）→ React 图表 / 候选区 / SVG 导出；`warp-gauge diagnose`（`cuda_events` / `nsys` / `ncu` 自动采集解析）从 timing 父记录派生 timeline / profiling RunRecord 与 DiagnosticReport / RuleHit，经 `/diagnosis` 与前端下钻展示；文档链路仍由 `tests/test_docs.py` 通过 `subprocess` 调用 `tests/check_docs.py` 校验；`.github/workflows/pr-smoke.yml` 在 `pull_request` 与 `push: main` 触发，Python 3.11，以 `CI=1` 复跑 `check_docs.py` 与 `pytest`。

**当前阶段**：阶段 16 源码实验闭环已收尾（tag `v0.14.0`，代码/测试提交 `746349f` / `a140af0`；验收报告 `docs/记录/验收报告/阶段16-—-2026-12-20.md`；阶段 16 任务卡归档 `tmp/`）；阶段 15 UI 双模式与简洁版已收尾（2026-12-20，tag `v0.13.0`，代码/测试提交 `76b8fdd` / `86d6706`）；`L20` 仍未关闭，待负责人确认；阶段 14 已收尾（`v0.12.0`）；阶段 13 已收尾（纯文档，无 tag）；阶段 12 已收尾（`v0.11.0`）。完整阶段历史、遗留项与优先级以 `docs/状态.md` 为准。

当前已建 `src/warp_gauge/`、`web/`、`recipes/`、`examples/local_cuda/`；`datasets/` 尚无实际用例，未建空壳。无 lint / 诊断命令；构建使用 `npm --prefix web run build`。

**代码级不变量**：
- 正确性先于性能；未过门禁不得进计时结论表。
- 候选必须经人工 GateDecision `approved` 才能构建；不自动批准，不把 `pending` / `unreviewed` 当通过。
- 拒绝 / 失败 / 跳过记录必须保留；不得伪造固定 commit、产物 hash、builder digest 或安装成功。
- 构建成功不等于测量通过：`build` 只给出门禁输入，仍须完整正确性门禁与真实 timing run。
- 候选 `visibility` 贯穿 API / 前端 / 导出；`private` / `closed` 不进公开检索与公开导出。
- `--no-gate` 在命令分发前被拒绝；门禁没有关闭开关。
- 没有候选通过门禁时 `run` 退出码为 `2`，且不写计时记录。
- 剖析数字只进诊断区，不进验收对比表。
- 派生指标不回写原始记录。
- 失败 / 中断记录必须保留。
- 重跑一致看产物哈希，不看 `run_id`。
- 稳定性不足时 `status=insufficient`，排序 / 相关性指标必须为 `null`；不得用单会话或单日期补齐。
- `ChartSpec` 只从 RunRecord / ViewMetric 派生，不引入第二份性能真值。
- 私有源码不进检索回路、不进公开导出。
- 作者声称值只作候选卡元数据，强制标「未复现」。
- 数字必须有来源；未获得写「未获得 + 原因」。
- 源码 Revision 不可变/内容寻址/幂等；保存修订不修改 `src/`、`examples/`、`web/` 原文件，也不覆盖旧修订。
- 调试预览明确 `formal=false` / `non_formal=true` / `not_recorded=true`，在独立临时沙盒运行，绝不写入正式 `RunRecord` / `charts` / 导出。
- 正式评测仅由人工填写 `approved_by` 触发（不自动批准候选、不绕过门禁）；失败/门禁未过保留原因，重跑追加新记录。
- 人工标注仅对成功的正式评测追加记录，未标注显示「待标注」；标注历史只追加不改写。

## 2. 权威顺序与冲突

```
任务卡 > CODEBUDDY.md > 执行手册 > 设计方案 > 决策台账 > 其他文档
```

- 权威顺序只用于范围、粒度与验收标准，不用于判断「谁更正确」。
- **冲突即停**：两份文档互斥、高优先级文档内部矛盾、或与代码现状矛盾 → 停下，引双方原文 + 倾向，等负责人裁决；不得自行取舍。
- **不是冲突**：高优先级没说、低优先级有规定 → 按低优先级执行，并在报告注明来源。

## 3. 红线

主题清单（条文见 `docs/执行手册.md` §4，不在此复制）：

- 不跳过正确性门禁直接出性能结论。
- 不自动批准候选；不把候选卡提交态或 `pending` 当闸门通过。
- 不伪造固定 commit、产物 hash、builder digest 或安装成功；不删拒绝 / 失败 / 跳过记录。
- 不把时间线 / 深度剖析数字混入验收对比表。
- 不删除失败 / 中断 / OOM 运行。
- 不把派生指标写回 RunRecord。
- 不采用作者声称值作为结论。
- 不把私有源码放进检索或公开导出。
- 不在协议 / 环境 / dtype / shape / 代码版本不一致时合并排名。
- 不编造命令、版本、指标、日期。
- 不自行裁决冲突、不自行开始下一阶段。
- 禁止 `git clean -fd`；删除先列清单等确认。
- 凭据不入库、不进日志、不进报告。

**协作约定**（非红线）：
- 一个 commit 一类改动（`feat` / `fix` / `test` / `docs` / `chore` 分开）；按路径显式 `git add`，不用 `git add -A`。
- 代码、配置、CLI 输出、字段名用英文；说明文档用中文。

## 4. 模块地图与「改哪跑什么」

### 4.1 代码地图

阶段 1 是扁平模块，不是子包；`docs/设计方案.md` §7 允许目录名按实际调整，分层职责不变。

| 文件 | 职责 |
|---|---|
| `src/warp_gauge/cli.py` | `probe` / `run` / `diagnose` / `serve` / `candidate` / `build` 入口与编排；拒绝 `--no-gate` |
| `src/warp_gauge/canonical.py` | canonical JSON（排序键、无空白、禁 NaN/Inf）与 `content_id` |
| `src/warp_gauge/errors.py` | `ContractError`：统一 `{code, field, message}` 结构；manifest / records / charts / auxiliary 校验共用 |
| `src/warp_gauge/manifest.py` | `ImplementationManifest@1` 校验、`impl_id`、`ManifestRegistry` |
| `src/warp_gauge/environment.py` | `EnvironmentFingerprint@1`、`env_id`、缺失原因 |
| `src/warp_gauge/components.py` | 组件注册表：shapes / 参考 / 容差 / 调用约定 / shape matrix |
| `src/warp_gauge/distributions.py` | 6 种固定输入分布的确定性生成 |
| `src/warp_gauge/gemm.py` | GEMM shape 矩阵、输入与 `reference_gemm_torch_mm@1`（torch.mm，禁 TF32） |
| `src/warp_gauge/activation.py` | 激活（SiLU）shape 矩阵、输入与 `reference_activation_silu_torch@1` |
| `src/warp_gauge/norm.py` | RMSNorm（eps=1e-5）shape 矩阵、输入与 `reference_norm_rmsnorm_torch@1` |
| `src/warp_gauge/rope.py` | RoPE split-half（base=10000）shape 矩阵、输入与 `reference_rope_torch@1` |
| `src/warp_gauge/fused_gemm.py` | 融合 GEMM（bias + GELU tanh）shape 矩阵与 `reference_fused_gemm_torch@1` |
| `src/warp_gauge/sampling.py` | 采样 v1 确定性过滤分布（temperature/top-k/top-p）与 `reference_sampling_torch@1` |
| `src/warp_gauge/sampling_v2.py` | 采样 v2：seed 确定性 uniforms 输入、逆 CDF one-hot 采样与 `reference_sampling_v2_torch@1`（独立 5 shape `sample_v2_*`） |
| `src/warp_gauge/kv_cache.py` | KV cache out-of-place 连续追加 shape 矩阵、输入与 `reference_kv_cache_copy_torch@1`（不修改输入缓存） |
| `src/warp_gauge/quantization.py` | 量化 INT8 对称 per-tensor 动态 W8A8 shape 矩阵、输入与 `reference_quant_gemm_torch@1`（量化数学参考） |
| `src/warp_gauge/moe.py` | MoE top-k 路由 + 专家加权累加 shape 矩阵、输入与 `reference_moe_torch@1`（无容量丢弃；并列按索引升序） |
| `src/warp_gauge/correctness.py` | 组件通用门禁：逐元素 / matrix 容差、分布、确定性、捷径检测、dtype/shape skipped 报告；Attention 参考；支持单张量或 tuple 输出（KV cache 的 `(k, v)`） |
| `src/warp_gauge/measure.py` | 组件固定协议（`attention_warm_v1` / `gemm_warm_v1` / `activation_warm_v1` / `norm_warm_v1` / `rope_warm_v1` / `fused_gemm_warm_v1` / `sampling_warm_v1` / `sampling_v2_warm_v1` / `kv_cache_warm_v1` / `quant_gemm_warm_v1` / `moe_warm_v1`）、warmup、CUDA events、轮换、round 统计 |
| `src/warp_gauge/records.py` | `RunRecord@1`、`RecordStore`（JSONL append-only）、`ArtifactStore`（内容寻址） |
| `src/warp_gauge/views.py` | `ViewMetric@1`、`comparability_group`、round bootstrap CI |
| `src/warp_gauge/stability.py` | 跨会话 / 日期覆盖、排序反转率、Spearman / Kendall、会话 bootstrap CI |
| `src/warp_gauge/charts.py` | `ChartSpec@1` 与 Pareto / 对比 / 热力 / 稳定性 / 血缘 / roofline 构建；`build_charts(..., dtype=None)`：Pareto/对比/稳定性 `dtype_scope`（selected/available/primary/impl 计数）；热力图 `cells` 按 `shape × dtype × impl_id` 拆分 + `impl_ids` + `shape_definitions`；稳定性 `adapter_versions` |
| `src/warp_gauge/diagnosis.py` | `cuda_events` timeline 采集、`nsys`/`ncu` 自动调用与解析（`parse_nsight_stats` / `parse_ncu_csv` / `capture_nsight`）、规则库（`kernel_time_share` / `launch_overhead` / `sm_throughput` / `memory_throughput` / `achieved_occupancy`）、`DiagnosticStore`（JSONL append-only） |
| `src/warp_gauge/auxiliary.py` | 候选卡 / 闸门决定 / 构建产物 / 诊断报告 / shape matrix 契约校验 |
| `src/warp_gauge/revisions.py` | 不可变源码修订：内容寻址/幂等保存、完整快照与 diff/父基线、可见性过滤、安全路径与大小校验、从修订生成候选 payload（不修改仓库源码） |
| `src/warp_gauge/previews.py` | 非正式调试预览沙盒：临时目录复制快照、隔离环境子进程与超时、复用受控本地 CUDA 构建/门禁/计时的临时沙盒、结果追加 `previews.jsonl`（`formal=false`/`not_recorded=true`，不写正式记录） |
| `src/warp_gauge/evaluations.py` | 正式评测与人工标注：占位/运行/成功/失败事件 append-only、人工确认人写入 GateDecision、复用受控构建/门禁/计时、RunRecord 血缘回指 Revision、人工标注追加与最新派生 |
| `src/warp_gauge/sources.py` | 只读源码访问：`list_sources` / `resolve_source` / `read_source_file`；固定内置 adapter 文件映射、本地 CUDA / 外部构建快照 `source.tar.gz` 安全读取、白名单路径与 tar 成员校验、大小/编码/二进制限制、不可用原因 |
| `src/warp_gauge/retrieval.py` | `CandidateStore` / `GateDecisionStore` / `BuildStore`、人工闸门派生、本地固定 commit 快照与隔离构建验证；外部源构建（`github_files` / tarball、规范化快照、外部入口加载计时、`cutlass_sm120_gemm` 调用约定）；本地 CUDA 候选分派到 `local_cuda.py` |
| `src/warp_gauge/local_cuda.py` | 本地 CUDA 算子接入：`extensions.local_cuda` 校验、源码文件/包含目录安全与快照、受控 nvcc 编译（生成绑定或源码模块、隔离 CUDA >=12.8、固定参数与失败日志）、预编译 `.so` hash / ELF / PyInit / 冒烟验证、`local_cuda@1` 加载与调用约定适配 |
| `src/warp_gauge/api.py` | GET 只读查询 + 显式 POST 源码实验：`/runs` `/views` `/charts` `/diagnosis` `/manifests` `/environment` `/candidates` `/builds` `/coverage` 及单项路由；`/coverage` 派生组件覆盖地图（覆盖 / 仅失败 / 未运行、实现数、可见性过滤）；`/charts` 与 `/charts/{chart_id}` 接受 `dtype` 可选参数；`/runs` 摘要含 `source_commit` / `build_artifact_id` / `env_fingerprint_id` / `code_version` |
| `src/warp_gauge/adapters/` | `ADAPTERS` 注册表、manifest 工厂、Triton Attention / GEMM / `triton_silu` / `triton_rmsnorm` / `triton_rope` / `triton_fused_gemm` / `triton_sampling` / `triton_sampling_v2` / `triton_kv_cache` / `triton_quant_gemm` / `triton_moe` 与 `cublas_gemm` 实现 |
| `web/src/RevisionExperiment.tsx` | 简洁版源码实验闭环：默认收起的「实验工具」状态栏 + 展开后「修订/预览/评测/标注」分页抽屉（高度受限、内部滚动），包含草稿角标、保存确认、修订列表/diff、非正式预览、人工确认人正式评测、人工标注；源码编辑器 12 行以保持左右栏平衡 |
| `web/src/panels/RevisionsPanel.tsx` | 详细版只读修订与评测面板：修订/评测/门禁/指标/标注展示（有修订或评测时渲染） |
| `tests/check_docs.py` | 零依赖文档校验；`tests/test_docs.py` 以 `subprocess` 复用 |
| `web/e2e/ui.e2e.mjs` | Playwright 浏览器级 E2E：真实证据数据（`local-data` / `stage6` 公开数据 / `stage8` 诊断数据）覆盖页面/主题/响应式/首屏几何/构建日志查看下载/公开报告（`views` 摘要 + 内联 SVG）/独立可读 SVG/规则引导单开手风琴与图皮下钻；空态/错误态/失败态/部分失败态 route fixture；21 张截图与像素容差视觉回归基线 `web/e2e/baselines/`（16 详细版 + 4 简洁版 + 1 阶段 16），新证据默认 `tmp/stage14-evidence/browser/`（可用 `WG_E2E_EVIDENCE` 覆盖） |
| `web/src/` | 只读前端：`App.tsx` 数据分区加载/错误重试/主题解析/默认简洁版与详细版模式外壳（`localStorage` + `?mode=`、头部模式切换）/详细版紧凑 Hero/环境参数与测量水印分组/4 KPI 去重与口径说明/吸顶导航/面板编排/运行记录→诊断与血缘定位高亮；简洁版 `SimpleDashboard.tsx`（单图表类型切换、dtype、状态/重试、在详细版查看锚点）、`SourceWorkbench.tsx`（实现/文件选择、只读查看、本地 CUDA 浏览器草稿编辑/重置/复制/差异提示）、`sourceDrafts.ts`（按 component/impl/path/基线 sha256 的 localStorage 草稿）；`panels/ChartsPanel.tsx`（dtype 工具条与范围标注、诊断/高亮透传）/ `DiagnosisPanel.tsx`（摘要优先、条目默认折叠、原始字段/证据折叠、诊断运行表折叠、定位高亮）/ `CandidatesPanel.tsx`（主从布局、闸门/可见性筛选、日志面板）/ `RunsPanel.tsx`（仅对有诊断提供「查看诊断」、无诊断空态、行展开详情、查看血缘定位高亮），`CoverageMap.tsx` 紧凑覆盖选择条、可访问 manifest 实现详情（复制 impl_id）、固定高度详情卡与内部滚动，`guidance.ts` 规则引导表（含复测图锚点），`report.ts` 公开 HTML 报告（`/views` 摘要 + 内联 SVG/数据表 + 私有过滤提示 + 按实现热力），`charts.tsx` 响应式图表、Pareto 编号点+可点击 key+横轴缩放/平移、对比 CI 对齐/排序、热力图按实现选择/色阶图例/shape 定义、稳定性折线/圆圈图例/轴标签抽样旋转/选中详情、血缘按 adapter 聚合+对齐+诊断可用性+定位高亮、失败热力格显式标注、可访问数据表与点/单元格下钻，`chartUtils.ts` 纯布局/热力/格式化原语，`constants.ts` 标签单一来源，`api.ts` / `clipboard.ts`，`export.ts` 内嵌样式 SVG 导出 + `countPublicDataNodes` 空图检测，`format.ts` 纯格式化/manifest/shape 摘要函数，`syntaxHighlight.ts` CUDA/C++ 源码 token 化（供 `SourceWorkbench.tsx` 只读展示），`styles.css` 设计系统/主题 token/响应式/深色对比，`types.ts` 契约类型 |
| `recipes/` | 可复现实验配方：各组件 `*_smoke.json`、GEMM baseline / fp16 对比、外部固定 commit 候选与本地 CUDA 示例配方 |
| `examples/local_cuda/` | 本地 CUDA 示例算子与候选卡（`silu.cu` / `gemm.cu` 及对应 `*_candidate.json`）、FlashAttention forward-only 受控准备脚本与候选 |

### 4.2 运行链路与落盘布局

`warp-gauge run` 的实际顺序：

```
recipe → ADAPTERS → 门禁（manifest dtype_support / shape_constraints；未声明项 skipped）
       → 仅通过者 → 组件固定协议（*_warm_v1）
       → ArtifactStore + append-only RunRecord
```

诊断链路：timing 父记录 → `warp-gauge diagnose` → `cuda_events` timeline / `nsys` 自动采集 / `ncu` 自动采集（或失败、工具缺失、权限不足、超时的 `not_available + reason`）→ timeline / profile / diagnostic_report 产物 + 新 RunRecord（`run_class=timeline|profiling`）+ DiagnosticReport / RuleHit → `/diagnosis` → 前端诊断区；不改写父 RunRecord。

检索链路：CandidateCard（声称值标 `unreproduced`）→ GateDecision（人工 approved / rejected；拒绝写原因）→ `warp-gauge build`（只接受 approved）→ 固定 commit 快照 + builder digest + 构建验证 → 预构建 Manifest（`build_artifact_id=null`）→ 最终 Manifest（回指 build）→ `warp-gauge run --build-artifact` → 正确性门禁 → timing RunRecord。既有 RunRecord / 诊断 / ChartSpec 不被改写。

- `--no-gate` 在命令分发前被拒绝（`cli.py:1001-1002`）；没有候选过门禁时退出码 `2` 且不写计时记录（`cli.py:237`）。
- 本地 CUDA 候选统一用 `extensions.local_cuda` 声明：`mode=source|binary`、`component/call_style∈{attention,gemm,activation}`、`entry_function`、`dtype_support`、`shape_constraints`；源码模式可给 `source_dir` + `source_files`（或目录扫描）、`include_dirs`、`license_text_ref`、`binding_mode=generated|module`、`module_name`、`compile_defines`、`nvcc_flags`（固定白名单）、`target_arch`（默认 `sm_120`）、`timeout_seconds`、`cuda_home`；二进制模式给 `binary_path` `.so`、可选 `binary_sha256` 与 `module_name`。候选默认 `visibility=private`（未显式指定时）。
- 本地 CUDA 源码构建只执行固定 `nvcc` 编译/链接调用，不执行外部 `setup.py` 或 shell 脚本；源码文件拒绝绝对路径 / `..` / symlink 逃逸 / 超限；生成 `source.tar.gz`、`kernel.so`、`build.log`、`build_report.json`、`prebuild_manifest.json`；失败保留原因、日志与记录，`artifact_hash=null` 且不写最终 manifest；源码模式 `artifact_hash` 为编出的 `.so` 内容 hash，`source_tree_hash` 进 `extensions.local_cuda` 与构建记录。二进制模式校验文件 hash、ELF 64-bit x86_64、`PyInit_*` 符号、加载与冒烟输出，记录 `reproducibility=binary_only_weaker`，不声称源码/工具链血缘；`binary` 预构建 manifest 仅通过 `extensions.prebuild=true` 允许 `build_artifact_id=null`。
- 本地 CUDA 编译需要隔离 CUDA >=12.8 且支持目标 `compute_120`（优先 `WARP_GAUGE_CUDA_HOME`，再 `CUDA_HOME`/`CUDA_PATH`/PATH/`/usr/local/cuda`）；torch 头文件依赖的 `nvidia/*/include` 自动加入。FlashAttention forward-only 受控准备脚本 `examples/local_cuda/prepare_flash_attention_forward.py` 固定校验 sdist sha256 `d0f9f0b0…`，裁剪 head_dim 64 forward、移除 backward、加 `warp_gauge_flash_fwd` 布局适配，manifest 仅声明 `bf16`（fp16 在 `mha_base/large_magnitude` 门禁失败未放宽）。
- `ViewMetric` 不落盘；`/views` 在每次请求时从 timing 记录派生（`api.py` 的 `list_views`）。`ChartSpec` 同样不落盘，`/charts` 从记录与 ViewMetric 派生。`DiagnosticReport` 落 `diagnostics.jsonl`，API 只读派生、不回写记录。
- 完整路由：只读 GET `/health` `/environment` `/runs` `/runs/{run_id}` `/views` `/charts` `/charts/{chart_id}` `/diagnosis` `/diagnosis/{diag_id}` `/manifests` `/manifests/{impl_id}` `/candidates` `/candidates/{candidate_id}` `/builds` `/builds/{build_artifact_id}` `/builds/{build_artifact_id}/log` `/sources` `/sources/{impl_id}` `/sources/{impl_id}/file` `/revisions` `/revisions/{revision_id}` `/revisions/{revision_id}/diff` `/previews` `/previews/{preview_id}` `/evaluations` `/evaluations/{evaluation_id}` `/evaluations/{evaluation_id}/labels`；显式 POST `/revisions`、`/revisions/{revision_id}/preview`、`/revisions/{revision_id}/evaluations`、`/evaluations/{evaluation_id}/labels`（修订/预览/评测/标注均沿用 `include_private` 可见性过滤，预览绝不写正式记录，正式评测必须提供 `approved_by`）；`/sources` 可按 `component` 过滤并沿用 `include_private`（public 不列出/不可读 private、closed）；`/sources/{impl_id}/file` 只接受相对 POSIX 路径且必须位于已解析文件集合，拒绝绝对路径/`..`/反斜杠/符号链接/越界/超限/二进制/非法 UTF-8；无写路由、不发起网络请求；列表与单项路由都接受 `include_private`，`/charts` 与 `/charts/{chart_id}` 另接受可选 `dtype`（默认主 dtype；返回 `dtype_scope`），`/diagnosis` 另接受 `run_id` / `impl_id` / `rule_id`。候选与构建（含构建日志）按候选 `visibility` 过滤；构建的可见性取自其候选。前端本地视图全局请求 `/manifests` 与 `/coverage` 用于 manifest 元数据展示。
- `candidate decide` 只追加决定，不修改原候选卡；最新决定生效，`--decision` 接受 `pending` / `approved` / `rejected`，`rejected` 必须写原因，`approved` / `pending` 的 `reason` 必须为 null。候选卡上的 `gate_status` 只是提交态。
- `build` 仅接受最新决定为 `approved` 的候选；本地候选要求 `fixed_commit` 等于当前 `HEAD`，用 `git archive` 取 `src/warp_gauge` 快照，记录 `artifact_hash` 与 `builder_digest`，并在临时目录按 `_BUILD_VERIFIERS` 导入并执行一次对应 kernel / 函数；构建失败 / 跳过写 `reason`，不写最终 manifest。快照取自 commit，**未提交改动不会被构建或测量**，改完代码先提交再 build。
- 外部候选（`source_type=github`）不要求候选 commit 等于平台 HEAD；按 `extensions` 的 `source_mode`（`tarball` 或 `github_files` + `include_paths`）从固定 commit 取快照，规范化 tar.gz 内容寻址，`BuildArtifact.extensions` 记录来源 / 入口 / 快照路径；`run --build-artifact` 解包快照到 `data/sources/<build_id>/` 并按 `entry_path` / `entry_function` / `call_style` 加载计时（支持 `gemm` / `gemm_bmm` / `attention` / `attention_positional` / `cutlass_sm120_gemm`）；不执行外部仓库构建脚本。外部候选校验失败（commit 404、许可缺失、快照 hash 不符、归档 symlink 逃逸等）写 `failed` 构建记录并保留原因。
- `run --build-artifact` 只测量该构建的最终 manifest，忽略 recipe 的 `adapters` 列表；构建状态非 `built` 或闸门不再是 `approved` 时直接停止。
- `diagnose` 需要 `--parent-run` 指向已成功的 timing 记录；recipe 的 dtype / shape / distribution 必须与父记录一致，否则停止。`cuda_events` 记录 100 次事件区间（默认 warmup 25）；`nsys` / `ncu` 自动调用 PATH 或 `~/.local/bin` 的工具，子进程按父记录 recipe / adapter 重放输入：`nsys` 用 `--capture-range=cudaProfilerApi` 解析 `cuda_gpu_kern_sum` 与驱动 wall window（写 `timeline.json` + `nsys_raw.log`），`ncu` 用 `--profile-from-start off --launch-count 1 --set basic --csv` 解析指标（写 `profile.json` + `ncu_raw.log`）；缺失 / 权限（`ERR_NVGPUCTRPERM`）/ 超时 / 解析失败保留 `not_available + reason` 与记录，不伪造指标。
- 默认隐藏 `private` / `closed` 记录，带 `include_private=true` 才返回；最小前端固定带该参数（`web/src/api.ts:1`）。
- Vite dev server 代理 `/runs` `/views` `/charts` `/manifests` `/environment` `/health` `/coverage` `/diagnosis` `/candidates` `/builds`（含 `/builds/{id}/log`）、`/sources`、`/revisions`、`/previews` 与 `/evaluations` 到 `127.0.0.1:8000`。
- 简洁版浏览器草稿只写 `localStorage`（键前缀 `wg-source-draft:v1:`，含 component/impl_id/path/基线 sha256），不写盘、不写仓库、不调用写接口、不编译/运行/修订；本地 CUDA `binary` 模式无源码快照时源码区显示不可用 + 原因。

```
<data>/
├── records.jsonl          # append-only，一行一条 RunRecord（timing / timeline / profiling）
├── diagnostics.jsonl      # append-only，一行一条 DiagnosticReport
├── candidates.jsonl       # append-only，一行一条 CandidateCard
├── gate_decisions.jsonl   # append-only，一行一条 GateDecision；最新决定决定构建资格
├── builds.jsonl           # append-only，一行一条 BuildArtifact
├── manifests.jsonl        # impl_id → 规范化 manifest
├── environment.json       # probe 快照
├── runs/<run_id>/
│   ├── correctness.json   # timing
│   ├── samples.json       # timing
│   ├── manifest.json
│   ├── timeline.json      # timeline / profiling 诊断
│   └── diagnostic_report.json
└── builds/<build_artifact_id>/
    ├── source.tar.gz      # 固定 commit / 本地源码快照（外部或本地 CUDA 规范化 tar.gz）
    ├── kernel.so          # 本地 CUDA 编出产物或登记的预编译二进制
    ├── build.log          # 本地 CUDA 构建 / 验证日志（失败保留）
    ├── build_report.json  # builder 描述、验证结果、预构建 manifest
    ├── prebuild_manifest.json
    └── manifest.json      # 构建成功后回指 build 的最终 manifest
sources/<build_artifact_id>/  # 外部构建运行时解包缓存（可重建）
```

**recipe 契约与新增实现**：

- `_load_recipe` 必填 `{component, shape_id, dtype, seed, distribution}`；`component` 接受 `attention` / `gemm` / `activation` / `norm` / `rope` / `fused_gemm` / `sampling` / `sampling_v2` / `kv_cache` / `quantization` / `moe`，`shape_id` 必须在对应组件 `SHAPES` 中；`dtype` / `shape_id` 必须在 manifest 声明范围内。`adapters` 可选；省略时跑该组件全部条目。
- 注册表条目形如 `{manifest, invoke, adapter_version}`；`adapter_invoke` 按 `adapter_version` 解析；`run` 按 `manifest.component` 过滤适配器；外部构建 manifest 使用 `adapter_version=external_source@1` 并按 `extensions.external.call_style` 加载。
- `recipe["protocol"]` 当前**不被读取**：协议由组件注册表固定（各组件一个 `*_warm_v1`）。
- 新增组件：组件模块（shape / 参考 / 容差 / 输入生成）+ 在 `components.py` 注册 + 在 `components.py` / `measure.py` 加协议 + 在 `adapters/` 加 manifest 工厂与 `invoke` + 追加 `ADAPTERS` + `build` 的 `_BUILD_VERIFIERS` 按 `adapter_version` 增加验证器 + 前端 `COMPONENT_LABELS` + 独立 recipe 与测试；门禁 `shape_supported` 按 manifest `shape_constraints` 过滤，未声明 dtype / shape 记 `skipped + reason`。
- `/charts` 支持 `component` 查询参数（默认 `attention`）；`/views` 按 `(component, impl_id, dtype)` 分组；组件间不得合并排名。

### 4.3 文档校验的精确约束

`tests/check_docs.py`：
- 文档头八要素必须出现在文档前 15 行的 `> ` 引用行中，取其中的 `**加粗**` 字段（检查时去掉「本文档」前缀）。
- 例外：根目录 `README.md` 为对外 Landing page，不强制文档头八要素（仍在 `REQUIRED_PATHS` 中）。
- 必存在路径在 `REQUIRED_PATHS`（含 `docs/参考/经验库/全量.md` 与 `执行版.md`）；需文档头的文档在 `HEADER_DOCS`；八要素文案在 `HEADER_MARKERS`。
- 本地完整校验检查两个未入库、只读、被忽略的根目录输入件：`从0到1开发流程与规范.md`、`WarpGauge_原始需求.md`（登记于 `LOCAL_INPUT_PATHS`）；`CI=1` 模式显式跳过。二者不得提交、不得改写。
- 当前任务卡与状态一致性（`check_task_card()`）：`docs/状态.md` 的 `| 当前阶段任务卡 | \`...\` |` 必须指向存在的任务卡（收尾后暂无当前任务卡时允许显式写 `—`）；任务卡标题需为 `# 阶段 N 任务卡：...`，阶段号与文件名 `任务卡-阶段N-*.md` 一致，标题 slug 归一化后需包含文件名 slug；必须含 `## 0.` 至 `## 7.` 八个章节。`tests/test_docs.py` 含 3 项测试：`test_bootstrap_docs_complete`、`test_current_task_card_matches_state`、`test_task_card_gate_rejects_stale_title(tmp_path)`。
- 新增 / 重命名需强制校验的核心文档时，同步更新 `REQUIRED_PATHS` / `HEADER_DOCS` 与文档索引。

### 4.4 改哪跑什么

| 改动 | 现有测试 / 缺口 |
|---|---|
| `docs/`、`CODEBUDDY.md`、`README.md` 等文档 | `python tests/check_docs.py`（路径齐全 + 文档头八要素 + 当前任务卡与状态一致）；`pytest tests/test_docs.py` |
| `src/warp_gauge/canonical.py` | `tests/test_canonical.py` |
| `src/warp_gauge/manifest.py` | `tests/test_manifest.py`（含重复 `impl_id` 冲突） |
| `src/warp_gauge/environment.py` | 无直接单测；改 `probe` 字段时补测并跑 `.venv/bin/warp-gauge probe` |
| `src/warp_gauge/components.py` / `distributions.py` | `tests/test_gemm.py` + `tests/test_correctness.py` + 各组件测试 |
| `src/warp_gauge/gemm.py` / `adapters/triton_gemm.py` | `tests/test_gemm.py`（门禁、matrix 容差、组件隔离）+ 真实 `run` |
| `src/warp_gauge/activation.py` / `adapters/triton_silu.py` | `tests/test_activation.py` + 真实 `run` |
| `src/warp_gauge/norm.py` / `adapters/triton_rmsnorm.py` | `tests/test_norm.py` + 真实 `run` |
| `src/warp_gauge/rope.py` / `adapters/triton_rope.py` | `tests/test_rope.py` + 真实 `run` |
| `src/warp_gauge/fused_gemm.py` / `adapters/triton_fused_gemm.py` | `tests/test_fused_gemm.py` + 真实 `run` |
| `src/warp_gauge/sampling.py` / `adapters/triton_sampling.py` | `tests/test_sampling.py` + 真实 `run` |
| `src/warp_gauge/sampling_v2.py` / `adapters/triton_sampling_v2.py` | `tests/test_sampling_v2.py` + 真实 `run`（seed uniforms / 独立矩阵 / 逆 CDF one-hot） |
| `src/warp_gauge/kv_cache.py` / `adapters/triton_kv_cache.py` | `tests/test_kv_cache.py` + 真实 `run` |
| `src/warp_gauge/quantization.py` / `adapters/triton_quant_gemm.py` | `tests/test_quantization.py` + 真实 `run` |
| `src/warp_gauge/moe.py` / `adapters/triton_moe.py` | `tests/test_moe.py` + 真实 `run` |
| `src/warp_gauge/correctness.py` | `tests/test_correctness.py`（含故意失败、NaN/Inf、确定性、捷径、shape_supported / skipped dtype 报告） |
| `src/warp_gauge/measure.py` | `tests/test_measure.py`（协议固定项、warmup、轮换、统计量） |
| `src/warp_gauge/records.py` | `tests/test_records.py`（append-only、幂等、`record_hash`、血缘、内容寻址） |
| `src/warp_gauge/views.py` | `tests/test_views.py`（派生确定性、不可用 / 样本不足、可比性分组） |
| `src/warp_gauge/stability.py` | `tests/test_stability.py`（3 会话 / 2 日期、反转率、相关性、不足时 metrics 为 null） |
| `src/warp_gauge/charts.py` | `tests/test_charts.py`（ChartSpec 契约、chart_id 确定性、失败点、可见性、dtype 选择与 `dtype_scope`、热力图按实现拆分不混算、shape_definitions、稳定性 adapter_versions） |
| `src/warp_gauge/diagnosis.py` | `tests/test_diagnosis.py`（规则复算、报告 content ID、append-only store、CUDA timeline） |
| `src/warp_gauge/auxiliary.py` | `tests/test_auxiliary.py`（候选卡 / 闸门 / 构建 / 诊断 / shape matrix 契约） |
| `src/warp_gauge/retrieval.py` | `tests/test_retrieval.py`（内容寻址、幂等、闸门原因 / 最新决定、构建产物 / 失败 / 旧 commit、外部 github_files / tarball / 快照 hash / 许可缺失） |
| `src/warp_gauge/local_cuda.py` | `tests/test_local_cuda.py`（默认 private、spec / 路径安全 / symlink、源码快照与包含目录 hash、源码/二进制构建成功与失败日志、hash / ELF / PyInit 校验、调用约定适配、API 可见性）；真实 nvcc/GPU 构建见 `docs/记录/数据源手册.md` §3.9 |
| `src/warp_gauge/api.py` | `tests/test_api.py`（契约、错误语义、只读派生、可见性、`/diagnosis` 过滤、`/candidates` `/builds`）；`/sources` 路由另见 `tests/test_sources.py`；修订/预览/评测/标注路由见 `tests/test_revisions.py` / `tests/test_previews.py` / `tests/test_evaluations.py` |
| `src/warp_gauge/revisions.py` | `tests/test_revisions.py`（内容寻址/幂等/不可变/不覆盖旧修订、路径穿越/不可编辑/二进制/大小/可见性、diff、修订候选 payload） |
| `src/warp_gauge/previews.py` | `tests/test_previews.py`（非正式不写正式存储、隔离临时目录清理/日志脱敏、成功/失败/超时/不可用原因、配方与超时校验、真实无工具链沙盒路径） |
| `src/warp_gauge/evaluations.py` | `tests/test_evaluations.py`（人工 confirmed 必填不自动批准、构建/门禁/异常失败保留历史、重试新 attempt、成功 RunRecord+lineage、人工标注追加/最新/非法/可见性） |
| `src/warp_gauge/sources.py` | `tests/test_sources.py`（白名单/组件校验、内置 adapter / 本地 CUDA / 外部快照读取、binary 不可用原因、private/closed 过滤、路径穿越/符号链接/超限/二进制/非法 UTF-8、无写路由） |
| `web/src/App.tsx` 模式外壳 / `SimpleDashboard.tsx` / `SourceWorkbench.tsx` / `sourceDrafts.ts` | `npm --prefix web test`（`simpleMode.test.tsx`：默认简洁版、隐藏详细内容、模式持久化与 URL/非法回退、单图表切换、dtype、在详细版查看、源码只读/草稿恢复/重置/复制、错误重试/空态）+ `npm --prefix web run test:e2e`（`simple-*` 基线、草稿刷新保留与仓库源码未改、移动堆叠无溢出） |
| `src/warp_gauge/cli.py` | 无直接单测；至少跑真实 `run` / `diagnose` / `candidate` / `build` / `serve` 并保留输出证据 |
| `src/warp_gauge/adapters/` | `tests/test_correctness.py` + `tests/test_measure.py` + 真实 `run`；新实现不改核心代码 |
| `web/src/format.ts` | `npm --prefix web test -- src/format.test.ts` |
| `web/src/syntaxHighlight.ts` | `npm --prefix web test -- src/syntaxHighlight.test.ts`（CUDA token 化与语言识别） |
| `web/src/chartUtils.ts` | `npm --prefix web test -- src/chartUtils.test.ts`（标签避让、截断、session 格式、热力 AA 对比度） |
| `web/src/charts.tsx` 图表行为 | `npm --prefix web test -- src/charts.test.tsx`（长标签、CI 对齐/排序、热力按实现切换/shape 定义/图例、失败热力格、Lineage 截断、Stability 标签、Roofline） |
| `web/src/App.tsx` / `panels/` / `CoverageMap.tsx` / `charts.tsx` | `npm --prefix web test`（jsdom DOM 断言：水印、失败点、空态、加载/错误重试、请求拆分、导出入口、候选闸门 / 构建状态、覆盖地图切换、规则引导单开手风琴、本地 CUDA 元数据、构建日志查看、复制、图表下钻、公开报告入口、主题切换）+ `npm --prefix web run test:e2e`（真实浏览器首屏几何/截图/视觉容差回归/下载断言）；改布局/交互后同步 `web/e2e/baselines/`（`WG_UPDATE_BASELINES=1` 刷新需人工核对截图） |
| `web/src/export.ts` / `report.ts` / `guidance.ts` | `npm --prefix web test`（`export.test.ts` 内嵌样式/变量解析/private 过滤/`countPublicDataNodes` 空图检测；`report.test.ts` `/views` 摘要、内联 SVG、公开过滤与空态、本地私有过滤提示、按实现热力；`guidance.ts`） |
| `src/warp_gauge/api.py` `/coverage` 或 `/builds/{id}/log` | `tests/test_api.py::test_coverage_map_is_read_only_and_filters_visibility` / `tests/test_api.py::test_build_log_is_read_only_and_filters_visibility` + 既有 API 可见性测试 |
| `web/src/main.tsx` / `styles.css` / `vite.config.ts` | `npm --prefix web run build` + `npm --prefix web test` + `npm --prefix web run test:e2e`（像素容差视觉回归，L17 已落地） |

### 4.5 测试与 CI 事实

- `tests/conftest.py` 把 `src/` 插入 `sys.path`，pytest 不依赖 editable install；但 API 测试需要安装 `fastapi` / `httpx`。
- `tests/test_correctness.py`、`tests/test_measure.py`、`tests/test_gemm.py`、`tests/test_activation.py`、`tests/test_norm.py`、`tests/test_rope.py`、`tests/test_fused_gemm.py`、`tests/test_sampling.py`、`tests/test_sampling_v2.py`、`tests/test_kv_cache.py`、`tests/test_quantization.py`、`tests/test_moe.py` 用 `pytest.importorskip("torch")`；CI 只装 `.[dev]`，不装 torch，整模块跳过；CUDA 用例再加 `skipif`。外部 CUTLASS 调用约定需要 `nvidia-cutlass-dsl==4.9.0`（`.[cutlass]`），单元测试通过 monkeypatch 避免依赖网络/DSL。`tests/test_local_cuda.py` 不依赖 torch/nvcc：构建流程通过 monkeypatch 模拟编译/验证，真实 CUDA 证据由手工 CLI 运行产生。
- `CI=1` 只影响 `tests/check_docs.py` 跳过两个未入库输入件；`pytest` 仍全量收集，缺 torch 的模块自然跳过。
- `web/vite.config.ts` 的 `test.environment` 默认 `node`；需要 DOM 的测试在文件首行加 `// @vitest-environment jsdom`（如 `web/src/App.test.tsx`）；覆盖率只统计 `src/**/*.{ts,tsx}`（排除测试文件）。
- 浏览器级 E2E 使用 `playwright` 1.52.0（`web/e2e/ui.e2e.mjs`，独立于 vitest/CI）；截图与视觉回归基线提交在 `web/e2e/baselines/`（共 21 张：16 详细版 + 4 简洁版 + 1 阶段 16，Canvas 逐像素容差默认 0.003），新运行证据默认落 `tmp/stage14-evidence/browser/`（不覆盖历史 `stage10` / `stage12` 证据），可用 `WG_E2E_EVIDENCE` 指定绝对路径（`npm --prefix web` 下相对路径会相对 `web/` 解析）。主流程默认 `tmp/stage9-runs/local-data`（全私有 → 导出 SVG 阻止空图），公开报告流默认 `tmp/stage6-runs/data`，诊断流默认 `tmp/stage8-runs/data`，可分别用 `WG_E2E_DATA` / `WG_E2E_PUBLIC_DATA` / `WG_E2E_DIAG_DATA` 覆盖；空态/错误态/失败态/部分失败态用 route fixture。脚本自动查找 `~/.cache/ms-playwright/chromium-*`；缺少系统库时可用 `WG_BROWSER_LIBS` 指向运行库目录（本机实测以 conda nss/nspr + 本地解包 `libasound2t64` 组成目录注入）。
- **测试规模与覆盖率**：不在此固化快照；以 `docs/状态.md` 与当次 `pytest --collect-only -q` / `npm --prefix web run coverage` 输出为准。CI 的 Python 收集项少于本地（torch 模块整体跳过），两边数字不可直接对比。阶段 15 新增 `tests/test_sources.py` 与 `web/src/simpleMode.test.tsx`；阶段 16 新增 `tests/test_revisions.py`、`tests/test_previews.py`、`tests/test_evaluations.py` 与 `web/src/revisionExperiment.test.tsx`；阶段 16 新增视觉基线 `stage16-simple-experiment.png`（基线共 21 张），证据目录 `tmp/stage16-evidence/`（含 `browser/` 与真实 CLI/沙盒/正式评测证据；E2E 工作副本默认 `tmp/stage16-e2e-data/`，不覆盖历史 `stage12` / `stage14` / `stage15`）。

## 5. 每阶段收尾

`/end` 流程（详见 `.codebuddy/commands/end.md` 与 `docs/执行手册.md` §6）：

1. 前置校验：卡存在、DoD 已判定、无未上报冲突；除本阶段待收尾改动外无其他未提交内容。
2. 最后一遍实测：原样执行卡内测试与冒烟；任一失败停下。
3. 提交：按一类一提交显式暂存本阶段剩余改动；代码与测试先于收尾文档提交，不 amend、不跳过 hooks。
4. 里程碑与 tag：仅代码里程碑在最后一个代码提交上打 annotated tag；纯文档阶段不打 tag；tag 不指向收尾文档提交。
5. 刷新文档：状态、维护日志、CODEBUDDY 版本与空态、README / CONTRIBUTING 命令、CHANGELOG。
6. 写下一阶段任务卡并归档旧卡：`tmp/` 被忽略，移动后显式暂存原路径删除；禁止 `git clean -fd`。
7. 自检 + 八段验收报告，随收尾文档同一次提交；提交后 `git status` 干净。
8. 推送：当前分支有 upstream 时执行 `git push --follow-tags`，禁止 force push；无 remote / upstream 时报告「未推送 + 原因」。
9. 输出收尾清单并**停下**，不执行 `/clear` `/init` `/start`。

**DoD 结果格式**：只用 ✅ / ❌ / ⚠️ 图形；禁止「达成 / 部分 / 未达」作为结果值；⚠️ / ❌ 在说明列写原因。

## 6. 文档体系

不在此维护第二份索引：按问题找文档看 `README.md` 的「文档」表；当前阶段、任务卡与验收报告看 `docs/状态.md` §4；阶段 12 第一轮 UI 审视输入见 `docs/记录/UI/L20-审视记录-2026-12-18.md`；阶段 13 讨论记录与优化决定见 `docs/记录/UI/L20-讨论记录-2026-12-19.md`；用户指南见 `docs/指南/UI使用指南与常见问题.md`（含阶段 15 简洁版与源码草稿 §3.7）；阶段 15 验收报告见 `docs/记录/验收报告/阶段15-—-2026-12-20.md`，阶段 15 已收尾（tag `v0.13.0`）；阶段 16 源码实验闭环已收尾，验收报告见 `docs/记录/验收报告/阶段16-—-2026-12-20.md`（tag `v0.14.0`）；下一阶段任务卡未创建，待负责人确定方向。新增 / 重命名核心文档时，两份索引与 `tests/check_docs.py` 的 `REQUIRED_PATHS` / `HEADER_DOCS` 一起改。

## 7. 当前空态与阶段事实

权威来源是 `docs/状态.md`；这里只留干活会用到的指针，不复述明细。

- 当前阶段：阶段 16 源码实验闭环已收尾（2026-12-20，tag `v0.14.0`，代码/测试提交 `746349f` / `a140af0`；验收报告 `docs/记录/验收报告/阶段16-—-2026-12-20.md`；下一阶段任务卡未创建）；阶段 15 已收尾（`v0.13.0`）。`L20` 保持未关闭（需负责人确认），L16/L12–L19、规则指引内容校验与跨真实日期补数继续遗留。历史 tag 与优先级以 `docs/状态.md` 与 `docs/记录/验收报告/` 为准。
- 跨会话稳定性结论、成本账单：`—`（空态）。
- 未获得 / 未实现：FlashAttention 完整构建（仅 forward-only head_dim<=64 / bf16；fp16 门禁失败未放宽；backward / dropout / alibi / softcap / local / 其他 head dim 被裁剪）、容器 digest、跨机稳定性、峰值带宽 / roofline；CUTLASS C++ 工具链（系统 nvcc 12.4 不支持 sm_120，基线走 `nvidia-cutlass-dsl==4.9.0`）；KV cache v2 / 量化扩展 / MoE v2；通信 / 多卡（L11 继续遗留，不申请云端、不伪造）。
- 已装 `nsys 2026.6.1` / `ncu 2025.3.1`（`~/.local/bin`）；`ncu` 需 Windows 宿主开启 GPU 计数器权限；`diagnose --tool nsys|ncu` 已自动调用 / 解析，失败保留 `not_available + reason`（L8 已关闭）。
- 本地 CUDA 工具链：系统 `nvcc 12.4.99` 不支持 sm_120；阶段 9 本地源码构建使用隔离 conda CUDA 12.8.93（`tmp/stage8-runs/l1/cuda128-conda`，`WARP_GAUGE_CUDA_HOME`），实际源码构建 / 二进制 / FlashAttention 证据见 `docs/记录/数据源手册.md` §3.9。
- 测试项数、覆盖率与构建体积：不在此固化快照，以 `docs/状态.md` 与当次实测输出为准。
- 开发期恢复依据：状态 + 规约 + 命令 + 任务卡；不依赖启动期输入件。
