# 变更记录

> **文件名**：CHANGELOG.md（固定，不带版本号）
> **当前版本**：v0.4 · **对应 tag**：`v0.1.0` · **生成日期**：2026-12-11
> **维护方**：Agent · **上游文档**：设计方案 · 执行手册
> **标注约定**：已定 · 待实测 · 已否决 · `—` 空态
> **本文档唯一回答的问题**：每个 tag 交付了什么

## [Unreleased]

- 阶段 2（可视化与设计系统 v1）任务卡已写，等待负责人 `/start`；未开始实现。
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
