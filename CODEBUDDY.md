# CODEBUDDY.md

This file provides guidance to CodeBuddy Code when working with code in this repository.

> **文件名**：CODEBUDDY.md（固定，不带版本号）
> **当前版本**：v0.5 · **对应 tag**：`v0.1.0` · **生成日期**：2026-12-11
> **维护方**：Agent · **上游文档**：执行手册 · 设计方案
> **标注约定**：已定 · 待实测 · 已否决 · `—` 空态
> **本文档唯一回答的问题**：在这个仓库里干活要守什么

## 0. 常用命令

| 目的 | 命令 |
|---|---|
| 恢复状态并开工 | `/start` |
| 阶段收尾 | `/end` |
| 安装当前测试依赖 | `python -m pip install -q pytest`（需要 Python `>=3.11,<4`） |
| 跑全部测试（本地完整） | `.venv/bin/python -m pytest tests/ -q`（需两个未入库输入件存在） |
| 跑全部测试（新鲜 clone / CI） | `CI=1 python -m pytest tests/ -q`（跳过未入库输入件） |
| 跑单个测试文件 | `.venv/bin/python -m pytest tests/test_docs.py -q` |
| 跑单个测试 | `.venv/bin/python -m pytest tests/test_docs.py::test_bootstrap_docs_complete -q` |
| 文档校验（零依赖，本地完整） | `python tests/check_docs.py` |
| 复现 CI 文档校验 | `CI=1 python tests/check_docs.py` |
| GPU 依赖（RTX 5060 / sm_120） | `.venv/bin/python -m pip install torch --index-url https://download.pytorch.org/whl/cu128` |
| 环境探测 | `.venv/bin/warp-gauge probe` |
| 单会话真实运行 | `.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs` |
| 只读 API | `.venv/bin/warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000` |
| 前端依赖 / 测试 / 构建 | `npm --prefix web ci` / `npm --prefix web test -- --run` / `npm --prefix web run build` |
| 冒烟 | `.venv/bin/python -m pytest tests/ -q`（门禁 + 记录 + 视图 + API + 前端纯函数） |
| 平台构建 / lint / 诊断 | `—（构建用 npm；lint 与诊断未实现，不得编造）` |

**`/start` 纪律**：先读 `docs/状态.md` 全文 → `CODEBUDDY.md` → 当前任务卡 §0 点名章节；禁止全量读长文档，经验库只按章节查。卡内阶段与状态不一致、无未完成任务卡、最大卡标「挂起」、或卡内引用缺失 → 停下上报，不自行开工。

## 1. 这个仓库是什么

WarpGauge 是**可信 LLM 算子实验台**：按 LLM 组件枚举实现，先过正确性门禁，再按固定协议计时，记录不可变 RunRecord，并可视化测量血缘、失败点与诊断证据。

**架构骨架**：L0 发现与输入 → L1 构建与隔离 → L2 正确性门禁 → L3 测量 → L4 记录与血缘 → L5 诊断与分析 → L6 视图与导出。

**三核心契约**：`ImplementationManifest`（内容寻址）· `RunRecord`（不可变真值）· `ViewMetric`（派生只读）。字段见 `docs/设计方案.md` §3。

**当前可执行链路**：`warp-gauge run` → 正确性门禁（5 shape × 6 分布 × 支持 dtype）→ `attention_warm_v1` 计时 → append-only RunRecord → ViewMetric → 只读 API / 最小前端；文档链路仍由 `tests/test_docs.py` 通过 `subprocess` 调用 `tests/check_docs.py` 校验；`.github/workflows/pr-smoke.yml` 在 `pull_request` 与 `push: main` 触发，Python 3.11，以 `CI=1` 复跑 `check_docs.py` 与 `pytest`。

**当前阶段**：阶段 1 Attention 最小端到端已收尾，代码 tag `v0.1.0`；阶段 2 任务卡已写，等待负责人 `/start`。尚未做跨会话稳定性验收。

当前已建 `src/warp_gauge/`、`web/`、`recipes/`；`datasets/` 尚无实际用例，未建空壳。无 lint / 诊断命令；构建使用 `npm --prefix web run build`。

**代码级不变量**：
- 正确性先于性能；未过门禁不得进计时结论表。
- 剖析数字只进诊断区，不进验收对比表。
- 派生指标不回写原始记录。
- 失败 / 中断记录必须保留。
- 重跑一致看产物哈希，不看 `run_id`。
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

> 阶段 1 已按 `docs/设计方案.md` §7 建立模块目录；下表是模块映射，测试文件随功能落地。

文档校验的精确约束（`tests/check_docs.py`）：
- 文档头八要素必须出现在文档前 15 行的 `> ` 引用行中，取其中的 `**加粗**` 字段（检查时去掉「本文档」前缀）。
- 必存在路径在 `REQUIRED_PATHS`；需文档头的文档在 `HEADER_DOCS`；八要素文案在 `HEADER_MARKERS`。
- 本地完整校验检查两个未入库、只读、被忽略的根目录输入件：`从0到1开发流程与规范.md`、`WarpGauge_原始需求.md`（登记于 `LOCAL_INPUT_PATHS`）；`CI=1` 模式显式跳过。二者不得提交、不得改写。
- 新增 / 重命名需强制校验的核心文档时，同步更新 `REQUIRED_PATHS` / `HEADER_DOCS` 与文档索引。

| 改动模块 | 必须覆盖的测试范围 |
|---|---|
| `docs/`、`CODEBUDDY.md`、`README.md` 等文档 | `python tests/check_docs.py`（路径齐全 + 文档头八要素） |
| `src/warp_gauge/discovery/` | 候选来源解析、候选卡状态机、声称值强制「未复现」、闸门状态 |
| `src/warp_gauge/manifest/` | canonical JSON、哈希稳定性、字段校验、重复 `impl_id` 冲突 |
| `src/warp_gauge/build/` | 构建描述解析、产物标识、环境指纹、失败保留 |
| `src/warp_gauge/correctness/` | 容差边界、NaN/Inf、确定性、捷径检测；每个检查点配「故意失败」用例 |
| `src/warp_gauge/measure/` | 协议固定项、warmup、轮换、统计量与 CI；跨执行顺序 / 跨日趋势 |
| `src/warp_gauge/records/` | append-only、幂等、`record_hash`、血缘、失败记录、内容寻址 |
| `src/warp_gauge/views/` | `ViewMetric` 派生确定性、不可用 / 样本不足状态、可比性分组 |
| `src/warp_gauge/analysis/` | 诊断窗口过滤、剖析不入验收表、规则命中 |
| `src/warp_gauge/api/` | API 契约、错误语义、只读派生 |
| `src/warp_gauge/cli/` | 命令解析、退出码、真实运行证据输出、不得伪造未执行结果 |
| `web/` | 图表问句绑定、水印、失败点可见、导出、响应式 / 暗色 |
| `src/warp_gauge/adapters/` | 新实现接入冒烟：Manifest + 构建描述 + 冒烟输入，不改核心代码 |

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
- 代码 tag：`v0.1.0`（阶段 1，代码提交 `d59fc81`）。
- 验收报告：阶段 -1、阶段 0、阶段 1 报告已归档于 `docs/记录/验收报告/`；阶段 2 报告待后续 `/end`。
- 当前测试：文档校验 + 契约 / 记录 / 视图 / 门禁 / 测量 / API / 前端纯函数；覆盖率未采集。
- 未获得：Nsight Systems / Compute 实际输出、计数器权限、FlashAttention commit 与兼容性、容器 digest、跨会话稳定性。
- 已实现：`warp-gauge probe` / `run` / `serve`、最小前端、RunRecord / ViewMetric 链路。
- 开发期恢复依据：状态 + 规约 + 命令 + 任务卡；不依赖启动期输入件。
