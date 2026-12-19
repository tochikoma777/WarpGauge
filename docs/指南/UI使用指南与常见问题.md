# WarpGauge UI 使用指南与常见问题

> **文件名**：UI使用指南与常见问题.md（固定，不带版本号）
> **当前版本**：v1.0 · **对应 tag**：`v0.11.0` · **生成日期**：2026-12-19
> **维护方**：Agent · **上游文档**：README.md · 通俗介绍与使用说明.md · L20-讨论记录-2026-12-19.md
> **标注约定**：已定 · 待实测 · 已否决 · `—` 空态
> **本文档唯一回答的问题**：普通用户如何看懂、启动和使用当前 WarpGauge UI 页面

> 本指南基于当前实现（`v0.11.0`）编写；详细讨论背景与优化决定见 [L20-讨论记录-2026-12-19.md](../记录/UI/L20-讨论记录-2026-12-19.md)。

## 1. 快速开始

```bash
# 终端 1：启动只读 API（数据目录按你的实际数据选择，例如 tmp/runs）
.venv/bin/warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000

# 终端 2：启动前端开发服务器
npm --prefix web run dev -- --host 127.0.0.1
# 浏览器打开 http://127.0.0.1:5173
```

前端会把 `/runs`、`/views`、`/charts`、`/diagnosis`、`/candidates`、`/builds`、`/coverage`、`/environment` 等请求代理到 `127.0.0.1:8000`。页面读取的是本地私有视图（自动带 `include_private=true`）；公开报告与公开 SVG 导出会过滤 private/closed。

## 2. 页面由哪些部分组成

从上到下依次是：

1. **顶部 Hero / 操作区**：标题、组件选择器、导出公开报告、主题切换（自动/浅色/深色）、水印与交互反馈、4 个 KPI、环境版本行。
2. **吸顶导航**：组件覆盖 / 图表 / 诊断与引导 / 候选与构建 / 运行记录；滚动时高亮当前区块。
3. **组件覆盖**：各组件覆盖状态条与可折叠详情；点击组件切换当前查看的组件并跳到图表区。
4. **测量结果图表区**：6 张图——Pareto、逐实现对比、shape × dtype 热力图、趋势稳定性、测量血缘、Roofline/SOL。
5. **诊断归因与规则引导**：规则指引手风琴、诊断报告条目、诊断运行表。
6. **候选与构建**：候选卡、人工闸门状态、关联构建、构建日志与元数据。
7. **运行记录**：当前组件的 timing 运行明细与派生统计，可下钻诊断。

### 2.1 顶部 KPI 是什么意思

- **当前组件运行**：当前组件所有 timing 运行记录数（失败记录也保留计入）。
- **失败保留**：失败/未成功的运行与失败图表点数量（用于提醒失败没有被删除；当前实现存在重复计数风险，后续会修正）。
- **候选 / 构建**：全局候选卡数量 / 构建尝试数量（不是当前组件过滤数）。
- **诊断命中**：所有诊断报告中触发规则的次数（同一规则可在多份报告重复命中，不是不同规则数）。

## 3. 常见操作

### 3.1 切换组件

- 方式一：顶部「组件」下拉框。
- 方式二：点击组件覆盖区的任一组件标签（会切换并自动跳到图表区）。
- 切换后图表、运行记录按当前组件重新加载/过滤；诊断与候选区保持全局列表。

### 3.2 看懂 6 张图表

| 图表 | 回答的问题 | 怎么读/怎么用 |
|---|---|---|
| 速度 × 正确性 Pareto | 通过正确性门禁的实现谁更快？ | 横轴中位延迟（从 0 开始），纵轴通过/未通过；点击圆点查看实现详情、失败率、来源记录与复测入口 |
| 逐实现指标对比 | 各实现差多少、有多不稳定？ | 条形为中位延迟，误差棒为 95% CI；点击条形看 IQR/MAD、状态、样本/轮数 |
| shape × dtype 热力 | 哪个 shape/dtype 最慢或失败？ | 行是 shape，列是 dtype；颜色越深/越饱和表示相对越慢（目前按最大中位延迟分 5 档）；点击格子看实现与来源；失败/缺失有专门颜色与文字提示 |
| 测量血缘 | 这个数字来自哪次运行？ | 每行是一条 timing 记录：实现 → run_id → view，附 record_hash、状态、错误与来源 commit；可点「诊断 run」跳转 |
| 趋势稳定性与离散度 | 多次会话/跨日期结果稳定吗？ | 展示每个实现跨会话的中位数点、会话数/日期数、排序反转率、Spearman/Kendall；数据不足显示 `insufficient`，需要至少 3 会话、2 日期 |
| Roofline / SOL | 离硬件理论上限多远？ | 当前缺峰值带宽与 bytes/flops 数据，显示 `not_available + 原因`；不伪造 SOL |

每张图表卡还包含：
- 标题下方的问题句、状态徽章（`available` / `insufficient` / `not_available`）和水印；
- 「查看数据表」：可访问的文本表格替代；
- 「失败记录（保留并可见）」：失败实现与「定位诊断」；
- 「导出 SVG（公开）」：导出内嵌样式 SVG，但会过滤 private/closed 数据。

> 注意：如果当前图表所有数据都是 private/closed，公开导出会只剩坐标轴；这是隐私过滤的预期结果（后续会补充明确提示）。

### 3.3 从图表/运行记录跳到诊断

在图表选中详情、失败记录、血缘图或运行记录表点击「定位诊断/下钻」，页面会滚动到「诊断归因与规则引导」并按该 run 过滤诊断内容；点「清除筛选」恢复全部。

### 3.4 查看候选、构建与日志

- 候选卡摘要：来源类型、候选 ID 短 hash、可见性、闸门状态、许可证、固定 commit、硬件、dtype、作者声称值（全部标 `unreproduced`，未复现，不进入结论）。
- 「查看候选详情」可展开：来源 URL、完整 commit（复制）、决定人、候选 ID（复制）等。
- 每个候选下的构建条目：构建状态、模式、可见性、产物短 hash、原因/说明；可「查看构建日志」（按需加载 `/builds/{id}/log`，可下载 `.log`、复制），日志超过 200,000 字符会提示截断。
- 「查看构建详情」包含构建 ID、builder digest、source commit、artifact hash、闸门状态、创建时间、外部源入口或本地 CUDA 工具链/源码树 hash 等。

### 3.5 诊断归因与规则引导

- **规则指引**：5 条通用瓶颈规则（kernel 时间占比、启动开销、SM 吞吐、内存吞吐、occupancy）；命中规则排在前面并带「命中」标签；展开可看规则条件、含义、建议观察指标、下一步建议与复测图链接。
- **诊断报告条目**：来自 `warp-gauge diagnose` 的 timeline/profiling 运行，展示工具、状态、归因摘要、指标与规则命中；原始 metrics/窗口/证据属于技术细节。
- **诊断运行表**：timeline/profiling 诊断运行的 run_id、工具、类别、状态、失败原因。

### 3.6 导出公开报告与 SVG

- 顶部「导出公开报告」：生成并下载当前组件的公开 HTML 报告（`/views` 摘要、图表 SVG/数据表、公开过滤）；文件名 `warp-gauge-{component}-public-report.html`。
- 每张图「导出 SVG（公开）」：内嵌主题样式，过滤 private/closed。
- 公开导出永远不会包含 private/closed 数据；本地私有视图中的这类数据仅在页面可见。

## 4. 术语大白话

### 4.1 实验与实现

- **组件（component）**：被测算子类别，如 Attention、GEMM、Activation（SiLU）、Norm、RoPE、Fused GEMM、Sampling、KV Cache、Quantization、MoE。
- **recipe**：一次实验的配方（组件、shape、dtype、seed、输入分布）。
- **shape / shape_id**：张量形状参数。如 `mha_base` 表示 `B=2, Hq=8, Hkv=8, Lq=128, Lkv=128, D=64, causal=false`（batch、query heads、KV heads、query 长度、KV 长度、head dim、是否 causal）。其他 shape 定义见组件模块；当前 UI 只显示 shape ID，后续会补可读说明。
- **dtype**：数据类型，如 fp32、fp16、bf16、INT8。当前 Pareto/对比/稳定性只展示记录数最多的主 dtype，其他 dtype 见热力图/数据表（后续会加显式切换）。
- **reference / tolerance / 正确性门禁**：用标准参考实现对被测实现逐项比对；容差内、无 NaN/Inf、确定性、非捷径才通过门禁；未通过不进性能排名。
- **protocol（计时协议）**：统一的考试规则，如 `attention_warm_v1`：25 次 warmup、每轮 100 样本、5 轮、CUDA events、warm cache、轮换实现顺序、统计中位/p95 和 95% CI。
- **manifest**：实现的身份证与配置单：名称、组件、语言（python/triton/cuda_cpp/cutlass 等）、许可证、dtype 支持、shape 约束、构建模式、来源 URL/commit、构建产物、adapter 版本、可见性。
- **adapter_version**：适配器版本名，如 `triton_silu@1`、`sdpa_math_wrapper@1`、`local_cuda@1`。
- **impl_id**：manifest 的内容指纹；同一 adapter 名在不同 commit、不同构建或不同可见性下会产生不同 `impl_id`。
- **source_commit**：源码 git commit；内置 adapter 当前记录运行时的平台仓库 commit。

### 4.2 记录、统计与诊断

- **RunRecord**：一条不可变运行记录（impl、环境、协议、配置、原始样本、状态、错误、来源）。
- **session / 会话**：一次运行的时间点（`started_at`）。
- **round / 轮**：一轮测所有实现，默认 5 轮，轮换顺序。
- **sample / 样本**：一次计时样本，每轮约 100 个，5 轮约 500 个。
- **ViewMetric**：从 RunRecord 派生的只读统计结果，不落盘、不回写。
- **中位延迟 / p95 / IQR / MAD / 95% CI**：速度中心值 / 尾部延迟 / 离散度 / bootstrap 置信区间。
- **诊断报告（DiagnosticReport）**：`diagnose` 生成的时间线/剖析证据与规则命中；timing 排名不受诊断影响。
- **规则命中状态**：`matched` 触发阈值；`not_matched` 规则适用但未触发；`not_evaluated` 该工具未提供规则所需指标。

### 4.3 ID / hash 是干什么的

它们是把内容用规范 JSON 序列化后做 SHA-256 得到的**内容指纹**（64 位十六进制；UI 常显示前 10 位缩写）。内容相同 ID 相同（去重），内容变一点 ID 就全变（防篡改、可追溯）。`run_id` 例外，是时间有序 UUID，用来指代“某一次运行”。

| 名称 | 标识什么 | 用途 |
|---|---|---|
| `impl_id` | 一份 manifest | 唯一标识实现快照 |
| `record_hash` | 一条 RunRecord | 原始记录指纹，图表/血缘/导出来源引用 |
| `run_id` | 一次运行 | 人类引用和跳转 |
| `env_id` / `env_fingerprint_id` | 环境快照 | 判断是否同一 GPU/库环境，环境不一致不能合并排名 |
| `protocol_id` | 计时协议定义 | 保证计时规则一致 |
| `config_hash` | 运行配置 | 判断配置是否一致 |
| `shape_matrix_id` | 组件测试矩阵 | 门禁覆盖范围一致 |
| `input_trace_hash` | 输入生成轨迹 | 保证输入可复现 |
| `view_id` | 派生统计视图 | 追溯统计来源 |
| `chart_id` | 图表数据快照 | 标识图表 |
| `candidate_id` / `decision_id` / `build_artifact_id` / `diag_id` | 候选 / 闸门决定 / 构建产物 / 诊断报告 | 内容寻址与追溯 |
| `artifact_hash` | 构建产物 | 重跑一致性比较看它，不看 run_id |
| `builder_digest` | 构建器/工具链描述 | 构建环境可追溯 |

链路：`recipe + manifest(impl_id) + protocol(protocol_id) + environment(env_id)` → `RunRecord(run_id, record_hash)` → `ViewMetric(view_id)` → `ChartSpec(chart_id)`。

## 5. 常见问题（FAQ）

**Q：为什么页面只显示激活和 GEMM 的数据？**
A：当前 `serve --data` 指向的数据目录只有这些运行记录（例如 `tmp/stage9-runs/local-data` 只有本地 CUDA 的 SiLU 与 GEMM 冒烟）。其他组件在其他数据目录（如 `tmp/runs` 覆盖 10 个组件），换数据目录启动 API 即可看到。

**Q：为什么有些图表只有一两个点？**
A：图表完全由真实记录派生，有多少通过门禁的实现就画多少点；单个实现只有 1 个点，单 shape/dtype 热力图只有少量格子是正常的。稳定性图没有折线通常是同一实现没有跨多个会话重复测量；不会用单会话或编造数据补齐。

**Q：为什么组件覆盖显示 8 个实现，图表只有 6 个点？**
A：Pareto/对比/稳定性当前只展示主 dtype（如 fp32）的 6 个实现；覆盖数包含全部 dtype（另有 2 个 bf16 本地 CUDA 实现）。热力图为 2 格，血缘图 8 条。后续会显式展示 dtype 范围并支持切换。

**Q：同一个实现名为什么有不同 `impl_id`？**
A：`impl_id` 是 manifest 内容 hash，manifest 包含 `source_commit`、`build_artifact_id`、dtype 支持、可见性等；同一 adapter 在不同平台 commit 或不同构建下会产生不同 `impl_id`。

**Q：`mha_base` 等 shape 是什么？**
A：`mha_base` = `B=2, Hq=8, Hkv=8, Lq=128, Lkv=128, D=64, causal=false`；其他 shape 定义在当前仓库组件模块的 `SHAPES` 中，UI 目前未展示可读定义（这是待优化项）。

**Q：热力图是把所有实现混在一起取中位数吗？**
A：当前实现确实把同一 `shape × dtype` 下所有实现的样本混在一起求中位延迟（`impl_ids` 列出参与实现）；这对比较不同实现不公平，已决定后续按实现拆分并加色阶图例与 shape 说明。

**Q：导出的 SVG 为什么只有坐标轴、没有数据？**
A：公开导出会删除 private/closed 数据；如果当前图表的数据全是 private（如当前 attention 数据），导出就只剩坐标轴。公开过滤是契约红线，后续会补充导出前检测与明确提示（不会偷偷把 private 放进去）。

**Q：为什么公有/私有的区分？我只是本地使用。**
A：这个标签用于**导出、共享、公开报告/API 部署**时过滤私有/受限内容，并满足外部候选/许可证约束；本地前端会带 `include_private=true` 显示全部。它是可见性过滤契约，不是加密/权限系统。

**Q：诊断面板里那堆数字/规则是什么？**
A：来自 `warp-gauge diagnose` 的工具采集结果（nsys/ncu/cuda_events）与规则阈值匹配；`matched/not_matched/not_evaluated` 表示规则是否触发或是否可评估；metrics 是工具解析出的原始指标（如 SM 吞吐、occupancy）。它是归因证据，不进入 timing 排名。

**Q：timing 失败和诊断失败有什么区别？**
A：timing 失败是实现/测量运行失败（如正确性门禁未过、执行异常、中断）；诊断失败是诊断工具没采到或解析不出证据（工具缺失 `skipped`、权限/超时/解析失败 `failed` 或报告 `not_available + reason`），不代表实现不好。

**Q：候选和构建是什么？**
A：候选是待审核的实现材料；人工闸门 `approved` 后才能构建；构建在隔离环境中按固定 commit 生成可验证产物与日志，只有 `built` 后才能进入正确性门禁与 timing。UI 只读展示。

**Q：为什么只有 5 份诊断报告、10 条规则命中？**
A：诊断需要显式执行 `diagnose`，当前数据只对一条 attention timing 记录做了 5 次诊断采集（2 次 ncu + 3 次 nsys），与组件/运行数量无对应关系。10 次命中是 5 份报告累计触发次数；规则库只有 5 条规则，全部出现过命中（同一规则在多份报告会重复命中）。

**Q：Roofline / SOL 是什么？为什么没图？**
A：SOL = Speed of Light（硬件理论上限利用率）。当前环境缺少有来源的峰值带宽规格，RunRecord 也缺少每个算子的 bytes/flops，所以只显示 `not_available + 原因`，不编造；补齐契约后可实现（建议先 GEMM 最小版本）。

**Q：如何让稳定性图出现折线、让热力图更丰富？**
A：需要补真实数据：在同一 commit 上跑多次会话（至少 3 会话），并真实跨至少 2 个日期；同时用多 shape × dtype 配方。不同 commit 会改变 `impl_id`，不利于同一实现连线；不能伪造日期或数据点。

## 6. 相关文档

- 详细讨论、数据证据与优化决定：[L20-讨论记录-2026-12-19.md](../记录/UI/L20-讨论记录-2026-12-19.md)
- 第一轮 UI 审视记录：[L20-审视记录-2026-12-18.md](../记录/UI/L20-审视记录-2026-12-18.md)
- 通俗介绍与使用说明：[通俗介绍与使用说明.md](通俗介绍与使用说明.md)
- 当前状态与遗留：[状态.md](../状态.md)
- 仓库规约：[CODEBUDDY.md](../../CODEBUDDY.md)
