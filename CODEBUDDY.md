# CODEBUDDY.md

This file provides guidance to CodeBuddy Code when working with code in this repository.

> **文件名**：CODEBUDDY.md（固定，不带版本号）
> **当前版本**：v0.10 · **对应 tag**：`v0.3.0` · **生成日期**：2026-12-12
> **维护方**：Agent · **上游文档**：执行手册 · 设计方案
> **标注约定**：已定 · 待实测 · 已否决 · `—` 空态
> **本文档唯一回答的问题**：在这个仓库里干活要守什么

## 0. 常用命令

| 目的 | 命令 |
|---|---|
| 恢复状态并开工 | `/start` |
| 阶段收尾 | `/end` |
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
| 环境探测 | `.venv/bin/warp-gauge probe` |
| 单会话真实运行 | `.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs` |
| 诊断运行（timeline） | `.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool cuda_events` |
| 诊断工具探测 | `.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool nsys`（`ncu` 同理；CLI 已装在 `~/.local/bin`，代码仍只探测并记 `not_available`） |
| Nsight 工具版本 | `nsys --version` / `ncu --version`；采集示例与 Windows 计数器权限见 `docs/记录/数据源手册.md` §3.3 |
| 只读 API | `.venv/bin/warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000` |
| 前端依赖 | `npm --prefix web ci` |
| 前端开发服务器 | `npm --prefix web run dev -- --host 127.0.0.1`（需先启动 `serve`；Vite 代理到 8000） |
| 前端单文件测试 | `npm --prefix web test -- src/format.test.ts` |
| 前端测试 / 构建 | `npm --prefix web test -- --run` / `npm --prefix web run build` |
| 前端覆盖率 | `npm --prefix web run coverage` |
| 平台 lint / 诊断 | `—（lint 与诊断未实现，不得编造）` |

**依赖口径**：`-e '.[dev]'` 会装好运行时依赖与 `pytest` / `httpx` / `pytest-cov`；`torch` / `triton` 属 `[gpu]`，CI 不装，相关测试模块靠 `pytest.importorskip` 跳过。前端命令均需 Node.js 20 LTS。

**`/start` 纪律**：先读 `docs/状态.md` 全文 → `CODEBUDDY.md` → 当前任务卡 §0 点名章节；禁止全量读长文档，经验库只按章节查。卡内阶段与状态不一致、无未完成任务卡、最大卡标「挂起」、或卡内引用缺失 → 停下上报，不自行开工。

## 1. 这个仓库是什么

WarpGauge 是**可信 LLM 算子实验台**：按 LLM 组件枚举实现，先过正确性门禁，再按固定协议计时，记录不可变 RunRecord，并可视化测量血缘、失败点与诊断证据。

**架构骨架**：L0 发现与输入 → L1 构建与隔离 → L2 正确性门禁 → L3 测量 → L4 记录与血缘 → L5 诊断与分析 → L6 视图与导出。

**三核心契约**：`ImplementationManifest`（内容寻址）· `RunRecord`（不可变真值）· `ViewMetric`（派生只读）。字段见 `docs/设计方案.md` §3。跨契约校验失败统一抛 `ContractError`（`{code, field, message}`），测试按该结构断言。

> **命名声明**：WarpGauge 与 `warpdotdev/Warp`（终端 / agentic 开发环境）及 NVIDIA Warp / `warp-lang`（GPU 仿真与 kernel 框架）**无关联**。

**当前可执行链路**：`warp-gauge run` → 正确性门禁（5 shape × 6 分布 × 支持 dtype）→ `attention_warm_v1` 计时 → append-only RunRecord → ViewMetric / 稳定性派生 → ChartSpec → 只读 API（`/runs` `/views` `/charts` `/diagnosis`）→ React 图表 / SVG 导出；`warp-gauge diagnose` 从 timing 父记录派生 timeline / profiling RunRecord 与 DiagnosticReport / RuleHit，经 `/diagnosis` 与前端下钻展示；文档链路仍由 `tests/test_docs.py` 通过 `subprocess` 调用 `tests/check_docs.py` 校验；`.github/workflows/pr-smoke.yml` 在 `pull_request` 与 `push: main` 触发，Python 3.11，以 `CI=1` 复跑 `check_docs.py` 与 `pytest`。

**当前阶段**：阶段 3 诊断链路已收尾（tag `v0.3.0`，代码/测试提交 `6198f3e`）；阶段 4 检索更新闭环任务卡已写，等待负责人 `/start`。已采集 1 条真实 `cuda_events` timeline 诊断（2 条规则命中）；验收后已在本机 WSL 用户目录补装 `nsys 2026.6.1` / `ncu 2025.3.1`，`ncu` 已取得真实 kernel 指标，但 `diagnose` 尚未自动解析（L8）。仍只代表当前单机。

当前已建 `src/warp_gauge/`、`web/`、`recipes/`；`datasets/` 尚无实际用例，未建空壳。无 lint / 诊断命令；构建使用 `npm --prefix web run build`。

**代码级不变量**：
- 正确性先于性能；未过门禁不得进计时结论表。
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
| `src/warp_gauge/cli.py` | `probe` / `run` / `serve` 入口与编排；拒绝 `--no-gate` |
| `src/warp_gauge/canonical.py` | canonical JSON（排序键、无空白、禁 NaN/Inf）与 `content_id` |
| `src/warp_gauge/errors.py` | `ContractError`：统一 `{code, field, message}` 结构；manifest / records / charts / auxiliary 校验共用 |
| `src/warp_gauge/manifest.py` | `ImplementationManifest@1` 校验、`impl_id`、`ManifestRegistry` |
| `src/warp_gauge/environment.py` | `EnvironmentFingerprint@1`、`env_id`、缺失原因 |
| `src/warp_gauge/correctness.py` | 5 shape × 6 分布 × dtype 门禁、SDPA 参考、确定性 / 捷径检测 |
| `src/warp_gauge/measure.py` | `attention_warm_v1`、warmup、CUDA events、轮换、round 统计 |
| `src/warp_gauge/records.py` | `RunRecord@1`、`RecordStore`（JSONL append-only）、`ArtifactStore`（内容寻址） |
| `src/warp_gauge/views.py` | `ViewMetric@1`、`comparability_group`、round bootstrap CI |
| `src/warp_gauge/stability.py` | 跨会话 / 日期覆盖、排序反转率、Spearman / Kendall、会话 bootstrap CI |
| `src/warp_gauge/charts.py` | `ChartSpec@1` 与 Pareto / 对比 / 热力 / 稳定性 / 血缘 / roofline 构建 |
| `src/warp_gauge/diagnosis.py` | `cuda_events` timeline 采集、规则库最小集（`kernel_time_share` / `launch_overhead`）、`DiagnosticStore`（JSONL append-only） |
| `src/warp_gauge/auxiliary.py` | 候选卡 / 构建产物 / 诊断报告 / shape matrix 契约校验 |
| `src/warp_gauge/api.py` | 只读 FastAPI：`/runs` `/views` `/charts` `/diagnosis` `/manifests` `/environment` 及单项路由 |
| `src/warp_gauge/adapters/` | `ADAPTERS` 注册表、manifest 工厂、Triton 前向实现 |
| `tests/check_docs.py` | 零依赖文档校验；`tests/test_docs.py` 以 `subprocess` 复用 |
| `web/src/` | 最小只读前端（`main.tsx`）与纯函数（`format.ts`） |

### 4.2 运行链路与落盘布局

`warp-gauge run` 的实际顺序：

```
recipe → ADAPTERS → 门禁（fp32 / fp16 / bf16）
       → 仅通过者 → attention_warm_v1
       → ArtifactStore + append-only RunRecord
```

诊断链路：timing 父记录 → `warp-gauge diagnose` → `cuda_events` timeline（或工具缺失的 `not_available`）→ timeline / diagnostic_report 产物 + 新 RunRecord（`run_class=timeline|profiling`）+ DiagnosticReport / RuleHit → `/diagnosis` → 前端诊断区；不改写父 RunRecord。

- `--no-gate` 在命令分发前被拒绝（`cli.py:280-282`）；没有候选过门禁时退出码 `2` 且不写计时记录（`cli.py:153-155`）。
- `ViewMetric` 不落盘；`/views` 在每次请求时从 timing 记录派生（`api.py` 的 `list_views`）。`ChartSpec` 同样不落盘，`/charts` 从记录与 ViewMetric 派生。`DiagnosticReport` 落 `diagnostics.jsonl`，API 只读派生、不回写记录。
- 完整只读路由：`/health` `/environment` `/runs` `/runs/{run_id}` `/views` `/charts` `/charts/{chart_id}` `/diagnosis` `/diagnosis/{diag_id}` `/manifests` `/manifests/{impl_id}`；列表与单项路由都接受 `include_private`，`/diagnosis` 另接受 `run_id` / `impl_id` / `rule_id`。
- `diagnose` 需要 `--parent-run` 指向已成功的 timing 记录；recipe 的 dtype / shape / distribution 必须与父记录一致，否则停止。`cuda_events` 记录 100 次事件区间（默认 warmup 25）；`nsys` / `ncu` 已装在 `~/.local/bin`，但当前仍只探测版本并落 `not_available + reason`，尚未调用/解析真实报告（L8）。
- 默认隐藏 `private` / `closed` 记录，带 `include_private=true` 才返回；最小前端固定带该参数（`web/src/App.tsx:12`）。
- Vite dev server 代理 `/runs` `/views` `/charts` `/manifests` `/environment` `/health` 到 `127.0.0.1:8000`。

```
<data>/
├── records.jsonl          # append-only，一行一条 RunRecord（timing / timeline / profiling）
├── diagnostics.jsonl      # append-only，一行一条 DiagnosticReport
├── manifests.jsonl        # impl_id → 规范化 manifest
├── environment.json       # probe 快照
└── runs/<run_id>/
    ├── correctness.json   # timing
    ├── samples.json       # timing
    ├── manifest.json
    ├── timeline.json      # timeline / profiling 诊断
    └── diagnostic_report.json
```

**recipe 契约与新增实现**：

- `_load_recipe` 必填 `{component, shape_id, dtype, seed, distribution}`；`component` 只接受 `attention`，`shape_id` 必须在 `SHAPES` 中。`adapters` 可选；省略时跑 `ADAPTERS` 全部条目。
- 注册表条目形如 `{manifest, invoke, adapter_version}`；`adapter_invoke` 按 `adapter_version` 解析。
- `recipe["protocol"]` 当前**不被读取**：`command_run` 固定调用 `attention_warm_v1()`（`cli.py:125`），目前只有这一个协议。
- 新增实现：在 `adapters/__init__.py` 加 manifest 工厂与 `invoke`，追加到 `ADAPTERS`，在 recipe 的 `adapters` 中引用其版本，然后跑门禁 + 真实 `run`；不改核心模块。

### 4.3 文档校验的精确约束

`tests/check_docs.py`：
- 文档头八要素必须出现在文档前 15 行的 `> ` 引用行中，取其中的 `**加粗**` 字段（检查时去掉「本文档」前缀）。
- 必存在路径在 `REQUIRED_PATHS`；需文档头的文档在 `HEADER_DOCS`；八要素文案在 `HEADER_MARKERS`。
- 本地完整校验检查两个未入库、只读、被忽略的根目录输入件：`从0到1开发流程与规范.md`、`WarpGauge_原始需求.md`（登记于 `LOCAL_INPUT_PATHS`）；`CI=1` 模式显式跳过。二者不得提交、不得改写。
- 新增 / 重命名需强制校验的核心文档时，同步更新 `REQUIRED_PATHS` / `HEADER_DOCS` 与文档索引。

### 4.4 改哪跑什么

| 改动 | 现有测试 / 缺口 |
|---|---|
| `docs/`、`CODEBUDDY.md`、`README.md` 等文档 | `python tests/check_docs.py`（路径齐全 + 文档头八要素） |
| `src/warp_gauge/canonical.py` | `tests/test_canonical.py` |
| `src/warp_gauge/manifest.py` | `tests/test_manifest.py`（含重复 `impl_id` 冲突） |
| `src/warp_gauge/environment.py` | 无直接单测；改 `probe` 字段时补测并跑 `.venv/bin/warp-gauge probe` |
| `src/warp_gauge/correctness.py` | `tests/test_correctness.py`（含故意失败、NaN/Inf、确定性、捷径） |
| `src/warp_gauge/measure.py` | `tests/test_measure.py`（协议固定项、warmup、轮换、统计量） |
| `src/warp_gauge/records.py` | `tests/test_records.py`（append-only、幂等、`record_hash`、血缘、内容寻址） |
| `src/warp_gauge/views.py` | `tests/test_views.py`（派生确定性、不可用 / 样本不足、可比性分组） |
| `src/warp_gauge/stability.py` | `tests/test_stability.py`（3 会话 / 2 日期、反转率、相关性、不足时 metrics 为 null） |
| `src/warp_gauge/charts.py` | `tests/test_charts.py`（ChartSpec 契约、chart_id 确定性、失败点、可见性） |
| `src/warp_gauge/diagnosis.py` | `tests/test_diagnosis.py`（规则复算、报告 content ID、append-only store、CUDA timeline） |
| `src/warp_gauge/auxiliary.py` | `tests/test_auxiliary.py`（候选卡 / 构建 / 诊断 / shape matrix 契约） |
| `src/warp_gauge/api.py` | `tests/test_api.py`（契约、错误语义、只读派生、可见性、`/diagnosis` 过滤） |
| `src/warp_gauge/cli.py` | 无直接单测；至少跑真实 `run` / `diagnose` / `serve` 并保留输出证据 |
| `src/warp_gauge/adapters/` | `tests/test_correctness.py` + `tests/test_measure.py` + 真实 `run`；新实现不改核心代码 |
| `web/src/format.ts` | `npm --prefix web test -- src/format.test.ts` |
| `web/src/App.tsx` / `charts.tsx` | `npm --prefix web test -- --run`（jsdom DOM 断言：水印、失败点、空态、导出入口） |
| `web/src/export.ts` | `npm --prefix web test -- --run`（SVG 序列化与 private / closed 过滤） |
| `web/src/main.tsx` | `npm --prefix web run build`；浏览器截图仍未采集 |

### 4.5 测试与 CI 事实

- `tests/conftest.py` 把 `src/` 插入 `sys.path`，pytest 不依赖 editable install；但 API 测试需要安装 `fastapi` / `httpx`。
- `tests/test_correctness.py`、`tests/test_measure.py` 用 `pytest.importorskip("torch")`；CI 只装 `.[dev]`，不装 torch，整模块跳过；CUDA 用例再加 `skipif`。
- `CI=1` 只影响 `tests/check_docs.py` 跳过两个未入库输入件；`pytest` 仍全量收集，缺 torch 的模块自然跳过。
- **阶段 3 本地实测**：Python 67 项 + Vitest 11 项；CI 的 Python 项数少于 67（torch 模块跳过）。覆盖率 pytest 79%、vitest 61.57%（2026-12-12）。项数与覆盖率以当次 `pytest --collect-only` / 测试运行为准，不在文档中作为长期结论。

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

| 问题 | 文档 |
|---|---|
| 我要什么、哪些已拍板 | `docs/参考/原始需求.md` |
| 为什么这么定、代价、推翻判据 | `docs/决策台账.md` |
| 系统长什么样、为什么 | `docs/设计方案.md` |
| 怎么干活、红线、DoD、验收 | `docs/执行手册.md` |
| 文档版本 ↔ tag | `docs/文档维护日志.md` |
| 现在到哪、下一步 | `docs/状态.md` |
| 这一阶段做什么 | `docs/任务卡/` |
| 验收快照 | `docs/记录/验收报告/` |
| 真实返回 / 时间事实 / 成本 / 原则 / 全景 | `docs/记录/` 下对应占位文档 |

## 7. 空态登记

- `—`：跨会话稳定性结论、成本账单。
- 代码 tag：`v0.3.0`（阶段 3，代码/测试提交 `6198f3e`）；`v0.2.0` 为阶段 2，`v0.1.0` 为阶段 1。
- 验收报告：阶段 -1、阶段 0、阶段 1、阶段 2 报告已归档于 `docs/记录/验收报告/`；阶段 3 报告待后续 `/end`。
- 测试（阶段 3）：Python 67 项（文档 + 契约 + 记录 + 视图 + 稳定性 + 图表 + 门禁 + 测量 + 诊断 + API + 辅助契约）+ 前端 Vitest 11 项；覆盖率 pytest 79% / vitest 61.57%。
- 已装：`nsys 2026.6.1` / `ncu 2025.3.1` 在 `~/.local/opt`，入口 `~/.local/bin`；`ncu` 需 Windows 宿主开启 GPU 计数器权限。尚未自动接入诊断链路（L8）。
- 未获得：FlashAttention commit 与兼容性；容器 digest；跨机稳定性 / 更多会话；峰值带宽与 roofline。
- 已实现：`warp-gauge probe` / `run` / `diagnose` / `serve`、只读 API（`/runs` `/views` `/charts` `/diagnosis` `/manifests` `/environment`）、`cuda_events` timeline 诊断与 2 条规则命中、ChartSpec 五图 + roofline 空态、SVG 公开导出、DOM 测试、RunRecord / ViewMetric / 稳定性 / 诊断链路。
- 开发期恢复依据：状态 + 规约 + 命令 + 任务卡；不依赖启动期输入件。
