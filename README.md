# WarpGauge

**A Trustworthy LLM Kernel Lab** — 面向大模型算子的可信实验台。

> **文件名**：README.md（固定，不带版本号）
> **当前版本**：v0.4 · **对应 tag**：`v0.1.0` · **生成日期**：2026-12-11
> **维护方**：Agent · **上游文档**：设计方案 · 执行手册
> **标注约定**：已定 · 待实测 · 已否决 · `—` 空态
> **本文档唯一回答的问题**：人怎么安装、怎么跑、怎么贡献

> **名称声明**：WarpGauge 与 `warpdotdev/Warp`（终端 / agentic 开发环境）及 NVIDIA Warp / `warp-lang`（GPU 仿真与 kernel 框架）**无关联**。本项目是独立的 LLM 算子测量与可视化实验台。

## 亮点

- **正确性先于性能**：参考实现、dtype 分档容差、多分布输入、NaN/Inf、确定性与捷径检测，未过门禁不进性能结论。
- **趋势稳定复现是一等结果**：固定计时协议、执行顺序轮换、跨日复测；输出排序反转率、秩相关、离散度与置信区间。
- **测试与分析分离**：计时运行 / 时间线采样 / 深度剖析三类分列，剖析数字只进诊断区。
- **测量血缘可追**：内容寻址产物 + append-only RunRecord + 完整血缘，点图可下钻到单次测量。
- **美且可信的图表**：每图绑定问句、自带测量条件水印；不截断坐标轴、不省略误差棒、不隐藏失败点。

## 当前状态

**阶段 1 Attention 最小端到端已收尾，代码 tag `v0.1.0`；阶段 2 任务卡待 `/start`。** 当前可运行：文档校验、正确性门禁、`attention_warm_v1` 计时、append-only RunRecord、ViewMetric、只读 API 与最小前端。

- 实测数据：单会话协议冒烟（fp32 / `mha_base` / RTX 5060）；跨日稳定性尚未验收。
- 代码 tag：`v0.1.0`（代码提交 `d59fc81`）。
- 平台命令：`warp-gauge probe` / `run` / `serve` 已可用；详见下文。

## 五分钟上手

需要 Python `>=3.11,<4`（正式测量用 3.11.x）与 Node.js 20 LTS；文档校验零第三方依赖。

```bash
# 1. 文档与骨架校验（零依赖；新鲜 clone 使用 CI 模式）
CI=1 python tests/check_docs.py

# 2. Python 3.11 测量环境
python3.11 -m venv .venv
.venv/bin/python -m pip install -e .
.venv/bin/python -m pip install pytest httpx

# 3. GPU 依赖：RTX 5060（sm_120）需要 cu128 构建
.venv/bin/python -m pip install torch --index-url https://download.pytorch.org/whl/cu128

# 4. 全部测试
.venv/bin/python -m pytest tests/ -q

# 5. 探测环境并跑单会话协议冒烟
.venv/bin/warp-gauge probe
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs

# 6. 只读 API（127.0.0.1:8000）
.venv/bin/warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000
```

前端（确保 `node --version` 为 20.x）：

```bash
npm --prefix web ci
npm --prefix web test -- --run
npm --prefix web run build
npm --prefix web run dev -- --host 127.0.0.1
```

负责人本地完整文档校验使用不带 `CI=1` 的 `python tests/check_docs.py`，要求两个未入库输入件存在；CI 模式显式跳过输入件，不替代本地完整校验。

## 跑真实实验

```bash
.venv/bin/warp-gauge probe
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs
```

`run` 先跑完整正确性门禁（5 shape × 6 分布 × 支持 dtype），仅对通过候选执行 `attention_warm_v1`（25 warmup + 100 样本 × 5 轮，顺序轮换），输出 `run_id` / `record_hash` / 样本数与中位延迟，并写入 append-only RunRecord。

## 实测结果

| 实现 | 指标 | 边界 |
|---|---|---|
| `sdpa_math_wrapper@1` | 0.1552 ms 轮中位 | RTX 5060 8GB · `mha_base` · fp32 · normal · 单会话 5 轮 × 100 样本 |
| `triton_attention_fwd@1` | 0.0889 ms 轮中位 | 同上 |

> 单会话只证明协议链路，不声称跨日稳定复现、排序稳定性或跨机排名；失败 / 中断记录保留且可见。

## 面板 / 可视化

阶段 1 最小前端位于 `web/`：读取 `/runs`、`/views`、`/environment`，展示实现对比、状态、中位延迟、IQR、95% CI、轮数 / 样本与测量血缘；显示环境 / 协议 / shape / dtype 水印，失败记录保留并可见。完整设计系统与图表在阶段 2。

## 加一个方法 / 扩展

目标契约（阶段 1 已实现最小版本）：**一个实现 = 一份 `ImplementationManifest` + 一份构建描述 + 一组冒烟输入 + 一个适配器入口**，不改核心代码即可接入。字段见 `docs/设计方案.md` §3.1。

## 命令速查

| 目的 | 命令 |
|---|---|
| 文档校验（负责人本地完整） | `python tests/check_docs.py` |
| 文档校验（新鲜 clone / CI） | `CI=1 python tests/check_docs.py` |
| 全部测试 | `.venv/bin/python -m pytest tests/ -q` |
| 单测单个文件 | `.venv/bin/python -m pytest tests/test_docs.py -q` |
| 单测单个用例 | `.venv/bin/python -m pytest tests/test_docs.py::test_bootstrap_docs_complete -q` |
| 环境探测 | `.venv/bin/warp-gauge probe` |
| 单会话真实运行 | `.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json` |
| 只读 API | `.venv/bin/warp-gauge serve --data tmp/runs` |
| 前端测试 / 构建 | `npm --prefix web test -- --run` / `npm --prefix web run build` |
| 阶段开工 | `/start` |
| 阶段收尾 | `/end` |

## 边界与不做项

- 不做 LLM 自动生成 / 自动改写 kernel（已否决，见决策台账 D16）。
- 不做多用户在线服务 / 云端 SaaS；首版是本地单机工具。
- 不做模型训练 / 微调；测的是算子实现，不是模型质量。
- 不集成来源不明的实现；公开实现须有名来源、固定 commit 与许可登记。
- 不把作者声称的性能值写进结论；声称值只作候选卡元数据并标「未复现」。
- 私有源码不进检索回路、不进公开导出报告。
- 默认零云端支出；确需云端 GPU 逐次向负责人申请。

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
