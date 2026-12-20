# 变更记录

> **文件名**：CHANGELOG.md（固定，不带版本号）
> **当前版本**：v0.28 · **对应 tag**：`v0.14.0` · **生成日期**：2026-12-20
> **维护方**：Agent · **上游文档**：设计方案 · 执行手册
> **标注约定**：已定 · 待实测 · 已否决 · `—` 空态
> **本文档唯一回答的问题**：每个 tag 交付了什么

## [0.14.0] - 2026-12-20（阶段 16 源码实验闭环，已收尾）

阶段 16 源码实验闭环 W1–W6 已收尾；代码提交 `746349f`（feat）、测试提交 `a140af0`（test），tag `v0.14.0` 指向 `a140af0`，收尾文档提交在 tag 之后；`L20` 保持未关闭（需负责人确认）；下一阶段任务卡未创建（待负责人确定方向）；L16 / L12–L19、规则指引内容校验与跨真实日期补数继续遗留。

### Added

- **W1 不可变修订 Revision**：新增 `src/warp_gauge/revisions.py`（`source_revision@1`）：内容寻址 `revision_id`/`content_hash`/`source_tree_hash`、完整基线快照 + 编辑文件、diff/父修订/父基线、可见性（默认 private，禁止放宽私有基线）、不可变目录 `revisions/<id>/source/` + append-only `revisions.jsonl`；同内容重复保存幂等、不同内容不覆盖；路径/可编辑后缀/二进制/大小校验；`GET/POST /revisions`、`GET /revisions/{id}`、`GET /revisions/{id}/diff`、CLI `revision save/list`。
- **W2 非正式调试预览沙盒**：新增 `src/warp_gauge/previews.py`（`source_preview@1`）：临时沙盒复制修订快照，清理环境子进程 + 硬超时运行受控本地 CUDA 构建/门禁/固定协议冒烟（首批 `activation`/`gemm`/`attention`，其他 `not_available + reason`）；结果强制 `formal=false`/`non_formal=true`/`not_recorded=true`/`writes_formal_records=false`，只追加 `previews.jsonl`；成功/失败/超时/不可用保留真实原因与脱敏日志；临时目录清理，不写正式 `records.jsonl`/`runs/`/`charts`/导出；`GET /previews`、`POST /revisions/{id}/preview`、CLI `revision preview`。
- **W3 正式评测链路**：新增 `src/warp_gauge/evaluations.py` 事件流（`source_evaluation@1`，`pending → running → succeeded/failed`，append-only `evaluation_events.jsonl`）：仅对已保存 Revision + 调用方显式 `approved_by` 触发（缺省/空白拒绝，不自动批准候选），记录 `decided_by=approved_by` 的人工 `approved` GateDecision → 既有 `build_candidate` 受控构建 → 既有 `cli run --build-artifact` 强制正确性门禁 + 固定协议计时 → append-only `RunRecord`（`extensions.revision_id`，血缘回指 Revision）；构建/门禁/异常失败保留历史与原因；同一 Revision 重跑追加新 evaluation 与新记录；`GET/POST /evaluations`、CLI `revision evaluate/evaluations`。
- **W4 人工标注与 UI（简洁版视觉优化）**：`human_label@1` 追加 `labels.jsonl`（正优化/负优化/无优化/放弃/待定，必填标注人/理由，仅成功正式评测可标注，最新派生 + 历史保留，未标注显示「待标注」）；`GET/POST /evaluations/{id}/labels`、`POST /revisions/{id}/evaluations`、CLI `revision label`；前端新增 `RevisionExperiment.tsx`（默认收起的「实验工具」状态栏 + 展开后「修订/预览/评测/标注」分页抽屉，含草稿角标、保存确认、修订列表/diff、非正式预览、人工确认人正式评测、人工标注）与详细版只读 `RevisionsPanel.tsx`；源码编辑器行数收至 12 行、抽屉高度受限并内部滚动，简洁版左右栏重心保持平衡；Vite 代理 `/revisions` `/previews` `/evaluations`；可见性沿用 `include_private`。
- **W5 测试与真实证据**：新增 `tests/test_revisions.py`、`tests/test_previews.py`、`tests/test_evaluations.py` 与 `web/src/revisionExperiment.test.tsx`；Playwright E2E 新增阶段 16 流程（E2E 工作副本默认从 `WG_E2E_DATA` 复制到 `WG_E2E_WORK_DATA`，不写历史证据；`WG_E2E_EXPECT_REAL_BUILD=1` 断言真实构建/预览/评测成功）；新增基线 `stage16-simple-experiment.png`（基线 21 张），证据 `tmp/stage16-evidence/`（含真实 CLI/沙盒/正式评测记录与 `browser/`）。最终实测：pytest 214 passed（覆盖率 73%，6014 statements / 1598 missed）；vitest 58 passed（9 文件，90.62% statements / 70.78% branches / 78.31% functions）；build 通过；E2E 21 截图 + 4 下载通过（真实构建）；`CI=1 python tests/check_docs.py` 与 `tests/test_docs.py` 通过。
- **W6 文档**：刷新状态、设计方案（§6/§7 阶段 16 补充）、数据源手册 §3.14、UI 指南 §3.8、通俗介绍、README、CONTRIBUTING、CODEBUDDY、功能总览、开发日志、成本预算、文档维护日志、验收报告索引与八段验收报告 `docs/记录/验收报告/阶段16-—-2026-12-20.md`；`L20` 保持未关闭；L16/L12–L19、规则指引内容校验与跨日期补数继续遗留；已打 tag `v0.14.0`、未开始阶段 17、未创建下一阶段任务卡。

### Fixed

- 简洁版实验工具默认收起、展开后分页展示，修复阶段 16 初版把所有分区平铺导致左栏过高、左右重心失衡的问题；随后按负责人建议将简洁版从左右分栏改为全宽单工作区（顶部「性能图表 / 源码实验」切换，一次只显示一个面板），移动端与桌面行为一致；同步更新视觉基线与 E2E 交互。
- 修正实验抽屉内表单行/按钮/标签对齐（shape/dtype/按钮与确认人/评测按钮、标注表单统一网格布局，修订列表四列对齐）；点击展开或切换分页时自动滚到抽屉可见区域；预览/正式评测提交后立即显示进度条、步骤说明与已等待秒数并隐藏旧结果，避免长时间真实编译被误认为无响应；预览超时上限由 60s 提升到 180s。
- 预览沙盒 GateDecision 使用 `reason=null`（符合 approved/pending 契约）；E2E 阶段 16 流程暴露缺失的 Vite 代理并补全 `/revisions` `/previews` `/evaluations`；修复 `revisions._content_hash` 的 gzip mtime 非确定性（固定 `mtime=0`），保证 `revision_id` 跨进程/跨运行内容寻址稳定；阶段 16 详细版面板改用 DOM 断言替代含动态评测数值的像素基线。

## [0.13.0] - 2026-12-20

阶段 15 UI 双模式与简洁版；代码/测试提交 `76b8fdd` / `86d6706`，tag `v0.13.0` 指向 `86d6706`，收尾文档提交在 tag 之后；`L20` 仍保持未关闭；阶段 16 源码实验闭环任务卡已建立待 `/start`。

- **UI 双模式**：默认简洁版（`localStorage` 与 `?mode=simple|detailed`、非法值回退），头部模式切换位于主题切换旁；详细版保持原功能不变，仅增加模式切换。简洁版降噪头部（隐藏导出报告 / 环境参数 / 测量水印 / KPI / 吸顶导航），桌面左右分栏、移动上下堆叠无横向溢出。
- **只读源码访问**：新增 `src/warp_gauge/sources.py` 与 `GET /sources`、`/sources/{impl_id}`、`/sources/{impl_id}/file?path=...`。覆盖内置 adapter（固定映射）、本地 CUDA 构建快照（`builds/<id>/source.tar.gz`）与外部构建快照；二进制/缺失显式 `available=false + reason`；拒绝绝对路径/`..`/反斜杠/符号链接/越界/超限/二进制/非法 UTF-8，沿用 visibility 过滤；无写接口、无网络请求。
- **前端源码区**：实现/文件选择、路径/语言/只读或可编辑标识；本地 CUDA 源文件可用，草稿仅存浏览器 `localStorage`（key 含 component/impl/path/基线 sha256），显示差异提示、支持重置基线、复制源码、刷新/切换保留与关闭提醒；不写盘/不写仓库/不编译/不运行。
- **简洁版仪表盘**：单图表类型切换（默认 Pareto，可切对比/热力/血缘/稳定性/Roofline），显式 dtype 与范围、状态/空态/错误重试、最小选中详情与「在详细版查看」（保持组件、dtype、图表锚点）；隐藏导出、完整水印/环境、数据表与失败列表；不引入第二份性能真值。
- **UI 审查后优化**：详细版导出报告按钮移入「测量结果」区块，双模式头部控件位置一致；简洁版板块间距/视觉层级优化；源码区选择器防重叠、说明精简并加入 CUDA/Python 语法高亮；仪表盘精简说明、图表类型改下拉并移除血缘、命名优化；现代工作台视觉主题。
- **测试与证据**：pytest 198 passed（73% 覆盖率，新增 `tests/test_sources.py` 4 项）；vitest 55 passed（8 文件，90.42% statements，新增 `web/src/simpleMode.test.tsx` 与 `web/src/syntaxHighlight.test.ts`）；build 通过（JS 272.70 kB / CSS 49.41 kB）；Playwright E2E 20 张截图 + 4 下载通过（16 详细 + 4 简洁新基线 `simple-desktop-*` / `simple-mobile-*`，真实数据与历史证据不覆盖），证据 `tmp/stage15-evidence/browser/`。
- **边界**：不改测量协议/正确性门禁/RunRecord append-only/公开过滤；不实现编译/运行/修订/正式评测/人工标注（留阶段 16）；执行期未打 tag，`L20` 保持未关闭，L16/L12–L19、规则指引内容校验与跨真实日期补数继续遗留。

### 任务卡纠正（2026-12-20，纯文档）

- 撤销误建的阶段 15 L16 工程化与双语任务卡，建立阶段 15 UI 双模式与简洁版任务卡 `docs/任务卡/任务卡-阶段15-UI双模式与简洁版.md`；L16 恢复后续遗留，L20 保持未关闭；未修改代码/测试、未打 tag。

## [0.12.0] - 2026-12-19

阶段 14 L20 UI 深度再优化（按阶段 13 已采纳决定实施 W1–W6 并完成 3 轮审查反馈修复）；代码提交 `ba25e08`，tag `v0.12.0` 指向 `ba25e08`，收尾文档提交在 tag 之后；不改变测量协议 / 正确性门禁 / RunRecord append-only / 公开导出私有过滤；`L20` 保持未关闭（需负责人确认）。

### Added

- 只读 API 扩展（保持既有调用兼容）：`GET /charts` / `/charts/{chart_id}` 支持可选 `dtype` 参数；Pareto / 对比 / 稳定性返回 `dtype_scope`（selected / available / primary / impl_count_selected / impl_count_total）；热力图 `cells` 按 `shape × dtype × impl_id` 拆分（不混算不同实现）并返回 `impl_ids` 与 `shape_definitions`；稳定性返回 `adapter_versions` 且标题收窄为「趋势稳定性」；`/runs` 摘要补充 `source_commit` / `build_artifact_id` / `env_fingerprint_id` / `code_version`。
- 前端数据口径与可信展示：KPI 失败去重（timing 失败 + 诊断失败按唯一 run_id 去重）与可展开口径说明；顶部全局水印（环境/版本/协议/dtype/实现数/会话日期/私有模式）与每图紧凑条件标签 + 完整水印折叠；图表 dtype 显式切换与范围标注；接入 `/manifests` 并在覆盖详情可点击查看/复制 manifest 名称/语言/来源/许可证/完整 `impl_id`；热力图按实现拆分（选择器）、shape 定义说明、色阶图例、失败/缺失说明与数据表。
- 图表语义与可读性：Pareto 横纵网格线与同 adapter 多点短后缀/避让；对比图 95% CI 误差棒与蓝条中心对齐、图例说明、按中位延迟排序、单位/数据表说明；稳定性坐标轴标题、点点击/键盘选中详情、adapter/manifest 图例、8 色不混淆、无重复实现时明示排序指标不可计算、离散度移至详情；血缘摘要优先按实现分组、hash 小号等宽可复制、原始字段折叠并修复按钮字体/表格布局；Roofline 缺失条件说明不伪造 SOL。
- 页面降噪与交互：诊断标题清理、摘要优先（可用/不可用数、去重命中规则、归因摘要）、原始 metrics/窗口/版本/证据折叠、诊断运行表默认折叠；候选与构建主从布局 + 闸门/可见性筛选 + 独立日志面板；运行记录「查看诊断」文案、无诊断空态与行展开详情（run_id/record_hash/manifest/dtype/shape/可见性/来源/构建/跳转）。
- 导出与视觉：公开 SVG 导出前检测公开可见数据节点，全部 private/closed 时阻止导出空图并明确提示；公开 HTML 报告对本地私有数据过滤给出明确提示；按实现拆分公开报告热力图；深色模式卡片/图表边界与网格对比增强；16 张视觉回归基线人工逐张核对后刷新。
- 真实补数：固定 HEAD `78c16cf` 新目录 `tmp/stage14-data/`（19 条真实 timing / 5 impl / attention 3 会话同日 + 3 dtype × 3 shape + gemm 2 dtype + activation）；未伪造日期，跨真实日期 ≥2 天未完成已登记 ⚠️。证据汇总 `tmp/stage14-evidence/summary.json`。
- 审查反馈修复（3 轮 8+5+1 项）：环境参数与测量水印分组并移除重复环境行；覆盖详情固定高度/内部滚动与小字号；Pareto 编号点+可点击 key+横轴放大/缩小/平移/重置；稳定性折线 `fill` 修复、圆圈图例、轴标签抽样旋转与标题错开；血缘按 adapter 聚合、节点/统计文字对齐、从运行记录「查看血缘」定位高亮、仅对已有诊断显示「诊断」；诊断条目默认折叠且不重复通用规则；运行记录仅对已有诊断提供「查看诊断」并高亮对应诊断。
- 测试：pytest 194 passed（覆盖率 72%，4778/1336 missed）；vitest 47 passed（覆盖率 89.94% statements / 68.57% branches / 79.76% functions）；`npm --prefix web run build` 通过（JS 254.20 kB / CSS 35.63 kB）；Playwright E2E 通过（16 截图 + 4 下载 + `export-blocked.txt`，最终证据 `tmp/stage14-evidence/browser/`）；`CI=1 python tests/check_docs.py` 通过；零云端支出。

### Changed

- `web/src/charts.tsx` / `report.ts` / `export.ts` / `App.tsx` / `panels/` / `CoverageMap.tsx` / `styles.css` / `types.ts` / `format.ts` 与 `src/warp_gauge/charts.py` / `api.py` 按上述行为更新；README / CONTRIBUTING / 设计方案 / 数据源手册 / UI 指南 / 状态 / 功能总览 / 开发日志 / 成本预算 / CODEBUDDY / 文档维护日志同步。
- 新增阶段 14 验收报告 `docs/记录/验收报告/阶段14-—-2026-12-19.md`；阶段 14 任务卡归档 `tmp/任务卡-阶段14-L20-UI深度再优化.md`；阶段 15 任务卡已建立（2026-12-20 纠正：误建 L16 任务卡撤销，阶段 15 改为 UI 双模式与简洁版）；`L20` 保持未关闭（待负责人确认）；规则指引内容校验继续遗留。

## [Unreleased] - 2026-12-19（阶段 13，已收尾）

阶段 13 UI 方案探讨（纯文档阶段，无任务卡、无代码改动、无 tag）：完成两轮 UI 问答（16+6 项）与全部优化决定落盘、用户指南派生、文档分层迁移与链接校验；阶段 14 任务卡已建立。

### Added / Changed

- 新增 `docs/记录/UI/L20-讨论记录-2026-12-19.md`：页面组件/字段/图表/导出/诊断/候选/运行记录问题解释、候选与诊断数量说明、术语与 ID/hash 大白话、public/private 说明、补数据与 Roofline/SOL 可行性，以及已采纳优化决定与遗留事项。
- 新增 `docs/指南/UI使用指南与常见问题.md`：面向其他用户的启动、页面地图、6 图读法、术语/ID 解释与 FAQ。
- 文档分层迁移：`docs/指南/通俗介绍与使用说明.md`、`docs/指南/UI使用指南与常见问题.md`、`docs/记录/UI/L20-审视记录-2026-12-18.md`、`docs/记录/UI/L20-讨论记录-2026-12-19.md`；同步更新 README / 文档维护日志 / 状态 / CODEBUDDY / 验收报告索引 / 变更记录与文档内链接。
- 审查真实页面与既有证据数据（`tmp/ui-review-data` 合并既有目录，不入库、不伪造）：确认 11/11 组件、39 实现、45 记录、5 诊断报告、10 次规则命中、20 候选、25 构建；修复新文档中的短路径引用与链接。
- 新增 `docs/任务卡/任务卡-阶段14-L20-UI深度再优化.md`（下一阶段实施任务卡）与 `docs/记录/验收报告/阶段13-—-2026-12-19.md`。

### Notes

- 本阶段无代码/测试改动、无新测量数据、零云端支出；`L20` 保持未关闭；L12–L19 遗留项保留；诊断规则指引内容校验登记为遗留事项；阶段 14 未开始，任务卡为下一会话 `/start` 的唯一入口。

## [0.11.0] - 2026-12-18

阶段 12 按 `docs/记录/UI/L20-审视记录-2026-12-18.md` 与阶段 12 任务卡完成 L20 UI 深度优化；代码/测试提交 `c5a6310`（feat）、`edef33d`（test）；tag `v0.11.0` 指向 `edef33d`，收尾文档提交在 tag 之后；未修改后端 API/测量协议/正确性门禁/RunRecord append-only/ChartSpec 数值语义与历史证据。

### Added / Fixed

- **P0 导出可信修复**：`web/src/export.ts` 内嵌当前主题具体 SVG 样式、解析属性 `var()`、移除 private/closed 与安全重建 `<desc>`，导出 SVG 独立可读且无私有泄露；`web/src/report.ts` 与 `App.tsx` 消费公开 `/views` 并渲染当前组件测量摘要表 + Pareto/对比/热力/稳定性/血缘内联 SVG 或数据表，公开数据为空如实显示「暂无公开记录 + not_available reason」。
- **首屏与信息架构**：紧凑 Hero / 4 KPI / 紧凑覆盖选择条 + 折叠详情 / 图表区上移 / 吸顶导航 `aria-current` / 组件切换反馈与定位 / 移动 `390×844` 首屏可见数据入口且无页面横向溢出。
- **图表与无障碍**：`chartUtils.ts` 文本截断/宽度估计/标签避让/时间格式化/热力视觉原语与 `useChartWidth` 响应式宽度；Pareto 标签夹取避让、对比长名称/移动 CI 布局、热力主题 token + WCAG AA 对比 + 失败格显式 `failed` 与原因、交互 SVG `role="group"` + `aria-pressed`、每张图 `chart-data-table-*` 数据表、Lineage 长错误截断、Stability 完整时间格式与首尾夹取；水印/误差棒/CI/失败点/离散度/空态 reason 保留。
- **加载/错误与降噪**：数据加载拆分为全局节与组件节，组件切换仅重新请求 `/charts`；各分区独立 loading（`aria-busy`/`aria-live`）、错误横幅与重试，失败不再静默降级为空；构建日志加载/错误重试/不可用/截断；规则引导默认收起单开手风琴；候选/构建默认摘要 + 折叠详情 + hash/commit/日志复制；`unreproduced`、人工闸门、可见性标签与日志只读过滤保持。
- **主题与可访问性**：暗色 token 收敛单一 `:root[data-theme="dark"]`（移除 media 双份），App 解析 `auto/light/dark` 写入 `data-theme`；热力 token；移除 `not_run` 低透明度；提升小字号；skip link、`aria-live`、表格 caption；主题按钮显示动作 + 当前值；保留 `:focus-visible` / `prefers-reduced-motion`。
- **工程化与测试**：`App.tsx` 1176→683 行拆出 `panels/ChartsPanel.tsx` / `DiagnosisPanel.tsx` / `CandidatesPanel.tsx` / `RunsPanel.tsx`，抽出 `constants.ts` / `api.ts` / `clipboard.ts` / `chartUtils.ts`；新增 `chartUtils.test.ts` / `charts.test.tsx` 并扩展 `App.test.tsx` / `export.test.ts` / `report.test.ts` 至 vitest 40 项；E2E 更新为 16 张截图基线（新增桌面暗色图表、移动图表/热力、诊断命中、部分失败等）+ 5 下载 + Canvas 像素容差视觉回归（默认 0.003，`WG_VISUAL_TOLERANCE` 可覆盖）；证据统一落 `tmp/stage12-evidence/browser/`，不覆盖历史 `stage10` 证据。

### Data

- 2026-12-18：`npm --prefix web test` 40 passed；`npm --prefix web run coverage` 89.62% statements / 65.85% branches / 81.53% functions / 89.62% lines（阶段 10：70.58% / 62.27% / 67.16%）；`npm --prefix web run build` 通过（Vite 5.4.21，JS 225.98 kB / CSS 25.24 kB）；`npm --prefix web run test:e2e` 通过（16 screenshots、5 downloads、视觉回归通过）；`CI=1 python tests/check_docs.py` 通过；`pytest` 190 passed（无后端改动，覆盖率 72%，4756/1335 missed）；零云端支出。
- 真实证据：`tmp/stage12-evidence/browser/`（16 截图 + 5 下载 + `summary.json`）；关键下载 `build.log`、`public-report.html`（公开空态）、`chart-public.svg`（内嵌样式/私有过滤）、`public-report-measured.html`（stage6 公开 GEMM 0.0346~0.0923 ms + 4 内联 SVG）、`chart-public-measured.svg`（公开点 + 内嵌样式独立渲染一致）。

### Notes

- 阶段 12 已 `/end` 收尾并创建 annotated tag `v0.11.0`（指向 `edef33d`）；验收报告已归档 `docs/记录/验收报告/阶段12-—-2026-12-18.md`。负责人 2026-12-18 审查后反馈「整体有改进，但还是不满意」，`L20` 保持未关闭；负责人 2026-12-18 另指示：下阶段为 UI 方案探讨，不需要任务卡，下次会话也不用 `/start`（原阶段 13 任务卡已移入 `tmp/`）；未开始下一阶段、未宣布项目完成；其余遗留 L12–L19 按 D18 保留。

## [0.10.0] - 2026-12-17

阶段 10 UI 门面完善与交互体验收口（真实浏览器审视/L17、构建日志只读查看下载、N6/N7 交互与可读性深化、测试与文档刷新）；代码/测试提交 `a28c24b`（feat）、`1a7fba0`（test）；tag `v0.10.0` 指向 `1a7fba0`，收尾文档提交在 tag 之后；未修改测量协议、正确性门禁、RunRecord append-only、ChartSpec 语义与历史证据。

### Added

- 只读 API `GET /builds/{build_artifact_id}/log`：返回 `builds/<id>/build.log` 的 `available/content/size_bytes/truncated/visibility`；`build_artifact_id` 必须存在于 `BuildStore`，路径限制在 `builds/` 下；私有不带 `include_private` 返回 404，缺失日志返回 `available=false + reason`，最多返回前 200,000 字符；不暴露 `source.tar.gz` / `kernel.so`。`tests/test_api.py` 新增可见性、缺失日志、未知构建测试。
- 前端构建卡结构化元数据（构建 ID / builder digest / source commit / 闸门 / 创建时间、本地 CUDA mode/binding/entry/module/reproducibility/nvcc/source hash 等）与只读日志查看/下载（带 `include_private=true` 的本地 UI 视图）。
- 前端交互深化：规则引导增加 `retestCharts` 与 `#chart-*` 复测锚点；Pareto 点 / 对比条 / 热力单元格点击或键盘选中显示详情、来源记录与复测图链接；图表 tooltip、图例；失败记录可联动诊断筛选；候选卡结构化元数据与 `unreproduced` 明确展示。
- Playwright 1.52.0 浏览器级 E2E：`web/e2e/ui.e2e.mjs`、`npm --prefix web run test:e2e`；真实证据 `tmp/stage9-runs/local-data` + `tmp/stage8-runs/data`；10 张截图视觉回归基线存 `web/e2e/baselines/`；3 个下载断言（真实构建 `build.log`、公开 HTML 报告、公开 SVG）；空态/错误态/失败态 route fixture；证据落 `tmp/stage10-evidence/browser/`。
- 测试：前端 vitest 新增构建日志查看、复测链接与 Pareto 点下钻断言（19 项）；pytest 190 项；前端覆盖率统计限定 `src/**/*.{ts,tsx}`。

### Fixed（真实浏览器审视）

- 对比图左侧实现标签与条形重叠：扩大左边距至 160 并给中位数标签加描边底色。
- 图例圆点不可见：`legend-dot` 使用背景色而非 SVG `fill`。
- 图表/规则网格拉伸造成空白：`.charts` / `.guide-grid` `align-items: start`。
- 移动端图表整体缩放过小：`chart-body svg` 移动端 `min-width: 560px` 内部横向滚动，页面无横向溢出。
- `favicon.ico` 404：`web/index.html` 内联 SVG favicon。
- Vite dev 代理补齐 `/coverage` `/diagnosis` `/candidates` `/builds`（含构建日志）。

### Data

- 真实浏览器 E2E（2026-12-17）：主证据 `tmp/stage9-runs/local-data`（3 timing / 3 候选 / 3 构建，默认 private）通过；诊断数据 `tmp/stage8-runs/data` 通过；pytest 190 passed（覆盖率 72%，4756 statements / 1335 missed）；vitest 19 passed（70.58% statements / 62.27% branches / 67.16% functions）；`npm --prefix web run build` 通过；`check_docs.py` 通过；零云端支出。
- 真实截图/视觉回归基线：`desktop-light-top.png` / `desktop-light-charts.png` / `desktop-light-candidates.png` / `desktop-light-diagnosis.png` / `desktop-dark-top.png` / `mobile-light-top.png` / `mobile-dark-top.png` / `empty-state.png` / `error-state.png` / `failure-state.png`；下载证据 `build.log`（来自构建 `1d2cf9f8…`）、`public-report.html`、`chart-public.svg`（公开导出不含私有构建 ID / 日志内容 / private 元素）。

### Notes

- L17 关闭；负责人 2026-12-17 反馈当前 UI 不完全满意、先接受现状后期再优化，登记 L20；阶段 11 L7 结项审查任务卡已建待 `/start`；未开始下一阶段、未宣布项目完成。

## [0.9.0] - 2026-12-16

阶段 9 本地 CUDA 算子接入与评测（源码 + 二进制）+ UI 门面强化。代码/测试提交 `f30b9a7` / `db0cf2e`（feat）、`9a8954c` / `633f0c2`（test）；阶段 9 验收报告 `docs/记录/验收报告/阶段9-—-2026-12-16.md`；tag `v0.9.0` 指向代码/测试提交 `633f0c2`，收尾文档提交在 tag 之后。

### Added

- `src/warp_gauge/local_cuda.py`：本地 CUDA 算子接入。
  - 源码模式：`extensions.local_cuda`（`mode=source`、`component/call_style∈attention/gemm/activation`、`entry_function`、`source_dir`、`source_files`/目录扫描、`include_dirs`、`license_text_ref`、`binding_mode=generated|module`、`module_name`、`compile_defines`、`nvcc_flags` 固定白名单、`target_arch` 默认 `sm_120`、`timeout_seconds`、`cuda_home`）；隔离 CUDA >=12.8 工具链（`WARP_GAUGE_CUDA_HOME` / `CUDA_HOME` 等，要求支持 `compute_120`）；拒绝绝对路径 / `..` / symlink 逃逸 / 超限；固定 nvcc 编译/链接调用，不执行外部 `setup.py` / shell 脚本；生成 `source.tar.gz`、`kernel.so`、`build.log`、`build_report.json`、`prebuild_manifest.json`、`manifest.json`；记录 `source_tree_hash`、源码/包含目录文件 hash、工具链版本、`compile_args`、`artifact_hash`、`builder_digest`；失败保留原因/日志/记录且不写最终 manifest。
  - 二进制模式：`mode=binary` + `binary_path` `.so` + 可选 `binary_sha256` / `module_name`；校验文件 hash、ELF 64-bit x86_64、`PyInit_*` 符号、加载与冒烟输出；内容寻址复制到 `builds/<id>/kernel.so`；标注 `reproducibility=binary_only_weaker`。
  - 候选默认 `visibility=private`；`local_cuda@1` 适配器接入既有门禁 / 协议 / RunRecord / API / 前端；`binary` 预构建 manifest 仅允许 `extensions.prebuild=true` 时 `build_artifact_id=null`（契约测试覆盖）。
- 示例与 recipe：`examples/local_cuda/silu.cu` + `silu_candidate.json`、`gemm.cu` + `gemm_candidate.json`、`prepare_flash_attention_forward.py`（固定 sdist sha256 + forward-only 受控 patch）、`flash_attention_forward_candidate.json`；`recipes/attention_bf16_smoke.json`、`recipes/local_cuda_gemm_smoke.json`。
- 测试：`tests/test_local_cuda.py`（规范/路径安全/symlink、源码快照与包含目录 hash、源码/二进制构建成功与失败日志、hash/ELF/PyInit 校验、调用约定适配、默认 private 与 API 可见性、二进制预构建 manifest）；`tests/test_api.py` 新增 `/coverage` 只读可见性测试；总计 pytest 187 项，前端 vitest 18 项。

### Data

- SiLU 本地 CUDA 源码构建（隔离 CUDA 12.8.93、`sm_120`）：候选 `4fcd5e3b…` → `approved` → 构建 `1d2cf9f8…`（`artifact_hash=b5489f29…`、`builder_digest=sha256:e70a2149…`、`source_tree_hash=fae38ed5…`）→ activation 全矩阵门禁 passed → `run_id=01a27f24-5b08-733c-801e-2252152a2b4a`、500 样本 / 5 轮、中位 `0.011664 ms`、p95 `0.051541 ms`。
- 同一 `.so` 本地 CUDA 二进制注册：候选 `8a278b8e…` → 构建 `216ee949…`（`build_mode=binary`、`reproducibility=binary_only_weaker`）→ 门禁 passed → `run_id=01a27f24-7805-753a-b552-9d737cd51f83`、中位 `0.037488 ms`、p95 `0.063787 ms`。
- GEMM 本地 CUDA 示例 (fp32, `gemm_odd`)：构建 `168599b0…`（`artifact_hash=59262c0d…`）→ 门禁 passed → `run_id=01a27f25-26a0-7d8d-a223-6b48ad4d89c5`、中位 `0.011136 ms`、p95 `0.052970 ms`。
- FlashAttention 固定 commit `49774b31c8d1172a5b28f72e9aed0f322bf4ccba` / sdist sha256 `d0f9f0b0…` / BSD-3-Clause：forward-only head_dim<=64 受控构建 `5ecff6d6…`（`artifact_hash=1de82556…`、`builder_digest=sha256:8611dd71…`、`source_tree_hash=fc44dd3e…`、`binding_mode=module`、`module_name=flash_attn_2_cuda`）→ 候选 `dab4a335…` 人工 `approved` → bf16 门禁 5 shape × 6 分布 passed → `run_id=01a27f22-6ed8-7d32-b2dc-18974fbb75cc`、`record_hash=c667331c…`、500 样本 / 5 轮、中位 `0.019952 ms`、p95 `0.056371 ms`。fp16 两次受控构建（带 / 不带 `--use_fast_math`）均在 `mha_base / large_magnitude` 门禁失败（`max_abs_diff=0.0078125`、`max_rel_diff=6.7232`），未放宽阈值；最终 manifest 仅声明 `bf16`。
- 测试：pytest 187 passed；pytest 覆盖率 72%（4740 statements / 1335 missed）；vitest 18 passed；前端覆盖率 72.55% statements / 63.74% branches / 71.15% functions / 72.55% lines；`npm --prefix web run build` 通过；`check_docs.py` 通过（33 路径 / 16 文档头）；零云端支出。

### Added（UI 门面补充，负责人 2026-12-16 指令）

- 前端设计系统与信息架构升级：`web/src/styles.css` 重写为深浅色主题变量 + 响应式 + 卡片/状态/焦点/减少动效设计；`App.tsx` 增加品牌 Hero、KPI 统计卡、分区导航、主题切换、公开报告导出入口、候选声称值 `unreproduced`、本地 CUDA 构建元数据与诊断规则引导。
- 组件覆盖地图：`src/warp_gauge/api.py` 新增只读 `/coverage`（按组件返回覆盖 / 仅失败 / 未运行、实现数、成功/失败记录、可见性过滤）；`web/src/CoverageMap.tsx` 渲染可点击覆盖地图并联动组件切换。
- 诊断规则引导：`web/src/guidance.ts` 为 `kernel_time_share` / `launch_overhead` / `sm_throughput` / `memory_throughput` / `achieved_occupancy` 提供建议观察计数器、排查下一步与复测图；命中规则卡内联展示。
- 公开 HTML 可引用报告：`web/src/report.ts` 从公开 API（`include_private=false`）生成报告，含摘要、覆盖地图、图表元数据 / 失败点 / chart_id、诊断规则、候选 / 构建、运行记录与 run_id / record_hash；公开导出过滤 private / closed；`web/src/report.test.ts` 覆盖。
- roofline 空态说明补齐条件；`docs/决策台账.md` 新增 D18，`docs/状态.md` §8 新增 L12–L19 记录继续遗留；测试 pytest 187 / vitest 18。
- 测试：`web/src/App.test.tsx` 新增覆盖地图切换 / 规则引导 / 本地 CUDA 元数据 / 报告与主题入口断言；`tests/test_api.py` 新增 `/coverage` 可见性测试。

### Notes

- FlashAttention 仅 forward-only / head_dim<=64 / bf16 受控范围通过并关闭 L1；backward / dropout / alibi / softcap / local / 其他 head dim 被裁剪，完整工程构建属后续增强；fp16 失败证据保留，不以跳过或放宽冒充通过。
- 本地 CUDA 候选默认 `private`，不进入公开检索 / 公开导出；预编译二进制可复现性弱于源码构建，记录明确标注。
- L4 / L11 接受不关闭；L2 / L3 / L5 / L6 / L8 / L9 / L10 保持关闭；L7 结项审查按 D19 顺延至阶段 10 UI 门面完善与交互体验收口后、宣布项目完成前按 `docs/执行手册.md` §10 执行；未宣布项目完成。

## [0.8.0] - 2026-12-15

阶段 8 L8 Nsight 自动接入 + L10 采样 v2 + 项目收尾准备。代码/测试提交 `405b273` / `71dd1d4`；验收报告 `docs/记录/验收报告/阶段8-—-2026-12-15.md`；tag `v0.8.0` 由 `/end` 打在代码/测试提交。

### Added

- L8：`warp-gauge diagnose --tool nsys|ncu` 自动调用 PATH 或 `~/.local/bin` 下的 Nsight CLI，按父记录 recipe 重建输入并采集；`nsys` 解析 `cuda_gpu_kern_sum`（`kernel_time_share` / `launch_overhead_ms_per_iteration`），`ncu` 解析 `--csv` 指标（`duration_ms`、Compute/Memory throughput、Achieved Occupancy、寄存器/共享内存等）；新增 `sm_throughput` / `memory_throughput` / `achieved_occupancy` 规则；工具缺失 / 权限不足（`ERR_NVGPUCTRPERM`）/ 超时 / 解析失败落 `not_available + reason` 并保留失败 RunRecord。
- L10：新增 `sampling_v2` 组件：`sampling_v2.py`（独立 5 shape `sample_v2_min` / `sample_v2_odd` / `sample_v2_topk` / `sample_v2_topp` / `sample_v2_mixed`，seed 确定性 uniforms 输入进入 input trace，`reference_sampling_v2_torch@1` 做 fp32 softmax/filter + 逆 CDF one-hot）与 `adapters/triton_sampling_v2.py`（`triton_sampling_v2@1`、`sampling_v2_warm_v1`）；`manifest` component 枚举新增 `sampling_v2`；`_BUILD_VERIFIERS` 登记；新增 `recipes/sampling_v2_smoke.json`；前端组件标签新增 Sampling v2；测试新增 `tests/test_sampling_v2.py` 与 API / DOM 断言；sampling v1 不回归。
- 诊断 / 前端：DiagnosticReport 指标区展示 Nsight 标量指标；API `/diagnosis` 兼容 nsys/ncu 指标与规则过滤。
- 遗留：通信 / 多卡登记 L11 继续遗留（不申请云端多卡、不伪造多卡结果）；L1 FlashAttention 完成限时可行性验证并保留证据；L4 继续遗留，L2 / L3 / L5 / L6 / L9 保持关闭。

### Data

- L8 真实运行（2026-12-15，RTX 5060 Laptop 8GB）：`nsys 2026.6.1` 默认 100/25 → `run_id=01a27a27-defd-7228-9b4b-fa578a0d6832`、`diag_id=d09a2029…`，`kernel_count=100`、`kernel_ms_total=5.294554`、`kernel_ms_median=0.052765`、`kernel_time_share=0.817034`、`launch_overhead_ms_per_iteration=0.011857`，两规则 `matched`；`ncu 2025.3.1` → `run_id=01a27a28-188d-7bb0-bfd5-ffcdb85c693d`、`diag_id=b89a6927…`，`_attention_fwd` `duration_ms=0.122624`、Compute 14.55%、Memory 25.24%、Occupancy 8.33%，三条 Nsight 规则 `matched`。
- L10 真实运行：`sampling_v2` 全矩阵 × 三档 dtype × 六分布门禁 `passed`；`recipes/sampling_v2_smoke.json`（fp32 `sample_v2_mixed`，500 样本 / 5 轮）`run_id=01a27a27-134e-7154-abf5-219bcd89d9ae`、`record_hash=c17298f3…`、中位 `0.049888 ms`、p95 `0.072330 ms`；sampling v1 复跑 `run_id=01a27a27-219c-7017-850f-c7edd5ac04f8`、中位 `0.026736 ms` 不回归。
- L1 可行性证据：PyPI `flash-attn` 最新 `2.8.3.post2` 仅有 sdist、0 个 wheel；`pip download --only-binary=:all: --no-deps flash-attn` 返回 `No matching distribution found`；系统 `nvcc 12.4.99` 最高 `compute_90` 不支持 sm_120；源码编译需隔离 CUDA 12.8 工具链且涉及执行外部构建脚本（需负责人裁决），L1 继续遗留。
- 测试：pytest 151 / vitest 16；覆盖率 pytest 74%（3966 statements / 1041 missed）/ vitest 66.46% statements；`npm --prefix web run build` 通过。

### Notes

- 诊断 / 剖析数字只进诊断区，不进入 timing 验收对比表；不跨组件合并排名；`sampling_v2` 仍是单会话协议冒烟。
- L1：阶段 8 完成限时可行性验证；负责人决定尝试源码构建后，隔离 CUDA 12.8.93 工具链可编译 sm_120 hello 与单条 forward `.cu`，但全量 73 单元（含 backward）4 并发 590s 超时未产出 wheel，按约定停下。负责人 2026-12-15 采纳建议：阶段 8 `/end` 后新阶段做本地 CUDA 算子接入与评测（源码 + 二进制），FlashAttention 作为验证目标；L1 保持遗留。
- 未执行：L7 结项审查（负责人认可推迟至新阶段收尾后、宣布项目完成前执行）；未宣布项目完成。

## [0.7.0] - 2026-12-15

阶段 7 内存与精度组（KV cache / 量化 / MoE）。代码/测试提交 `f4e5e30` / `134c006`；验收报告 `docs/记录/验收报告/阶段7-—-2026-12-15.md`；tag `v0.7.0` 由 `/end` 打在代码/测试提交。

### Added

- KV cache 组件：`kv_cache.py`（5 独立 shape `kv_min` / `kv_odd` / `kv_decode` / `kv_base` / `kv_large`，`reference_kv_cache_copy_torch@1`，out-of-place 连续追加且不修改输入缓存）与 `adapters/triton_kv_cache.py`（`triton_kv_cache@1`、`kv_cache_warm_v1`）。
- 量化组件：`quantization.py`（5 独立 shape `quant_min` / `quant_odd` / `quant_base` / `quant_wide` / `quant_large`，INT8 对称 per-tensor 动态 W8A8 量化数学参考 `reference_quant_gemm_torch@1`）与 `adapters/triton_quant_gemm.py`（`triton_quant_gemm@1`、`quant_gemm_warm_v1`）。
- MoE 组件：`moe.py`（5 独立 shape `moe_min` / `moe_odd` / `moe_base` / `moe_wide` / `moe_large`，top-k 路由 + 专家加权累加，并列按专家索引升序，`reference_moe_torch@1`）与 `adapters/triton_moe.py`（`triton_moe@1`、`moe_warm_v1`）。
- 门禁支持 tuple 输出（KV cache `(k, v)`），单 tensor 报告与哈希行为保持；构建验证新增三个 `_BUILD_VERIFIERS` 分支。
- 三个独立 recipe：`recipes/kv_cache_smoke.json`、`recipes/quantization_smoke.json`、`recipes/moe_smoke.json`；前端组件标签新增 KV Cache / Quantization / MoE；测试新增 `tests/test_kv_cache.py`、`tests/test_quantization.py`、`tests/test_moe.py` 与 DOM 组件标签断言。

### Data

- 候选 / 闸门 / 构建：`triton_kv_cache@1` `candidate_id=1be201ed…` → `decision_id=77480792…` → `build_artifact_id=235ec683…` built；`triton_quant_gemm@1` `e959b5ef…` → `44640841…` → `79f279f7…` built；`triton_moe@1` `087feeae…` → `ef89c32d…` → `0857353a…` built；均指向 `134c006`，共享源码快照 `artifact_hash=bf038850…`。
- 端到端 `run --build-artifact`（fp32，500 样本 / 5 轮，门禁 `passed`）：KV cache `run_id=01a279e3-9b85-71b9-9e06-8007701b8779`、`record_hash=9860c8ef…`、中位 `0.090240 ms`；量化 `run_id=01a279e3-aad1-79e3-b28e-84a1ea2c871f`、`record_hash=c888b9c6…`、中位 `0.276960 ms`；MoE `run_id=01a279e3-be5a-7376-9d86-fc125543b409`、`record_hash=878a5d22…`、中位 `0.238608 ms`。证据目录 `tmp/stage7-runs/data/`。
- 测试：pytest 137 / vitest 14；覆盖率 pytest 74%（3636 statements / 942 missed）/ vitest 66.07% statements；`npm --prefix web run build` 通过。

### Known limits

- KV cache v1 仅 out-of-place 连续追加；paged / block-table / in-place 留待 v2。
- 量化 v1 仅 INT8 对称 per-tensor 动态 W8A8；非对称 zero-point、per-channel / per-block、FP8、INT4 打包留待后续。
- MoE v1 无容量丢弃；容量因子 / token drop / auxiliary loss 留待 v2。
- 单会话协议冒烟不构成跨会话 / 跨机稳定性；不跨组件合并排名；L8 / L10 不纳入本阶段。

## [0.6.0] - 2026-12-15

阶段 6 L9 外部构建 + 官方计时基线 + 组件组。代码/测试提交 `52b57dd`；验收报告 `docs/记录/验收报告/阶段6-—-2026-12-15.md`。

### Added

- L9 外部源码候选构建：`source_type=github` 固定 commit tarball 或 `github_files` 按声明路径快照；规范化 tar.gz 内容寻址；`BuildArtifact.extensions` 记录来源 / 入口 / 快照路径；`run --build-artifact` 解包快照加载外部入口计时；支持 `gemm` / `gemm_bmm` / `attention` / `attention_positional` / `cutlass_sm120_gemm` 调用约定。
- 官方计时基线：本地 `cublas_torch_mm@1`（`torch.mm`，fp32 禁用 TF32）；外部 CUTLASS `7874692d…` @ `4c307811…`（BSD-3-Clause，固定 `nvidia-cutlass-dsl==4.9.0`，Sm120 CuTe DSL 入口），均走 candidate → 人工闸门 → build → timing。
- 五组件：激活 SiLU（`triton_silu@1`、`activation_warm_v1`）；Norm RMSNorm eps=1e-5（`triton_rmsnorm@1`、`norm_warm_v1`）；RoPE split-half base=10000（`triton_rope@1`、`rope_warm_v1`）；融合 GEMM bias+GELU tanh（`triton_fused_gemm@1`、`fused_gemm_warm_v1`，manifest `component` 枚举新增 `fused_gemm`）；采样 v1 确定性 temperature/top-k/top-p 过滤（`triton_sampling@1`、`sampling_warm_v1`）。
- 组件独立 5 shape 矩阵与 recipes：`activation_smoke.json`、`norm_smoke.json`、`rope_smoke.json`、`fused_gemm_smoke.json`、`sampling_smoke.json`、`gemm_fp16_smoke.json`、`gemm_baseline_compare.json`、`gemm_fp16_compare.json`；`pyproject.toml` 新增 `cutlass` extra。
- 前端组件标签新增 Activation / Norm / RoPE / Fused GEMM / Sampling，构建条目显示外部来源与入口。

### Changed

- 门禁按 manifest `dtype_support` / `shape_constraints` 将未声明 dtype / shape 记 `skipped + reason`，不计通过、不阻断已声明项；recipe dtype/shape 必须在声明范围内。
- 构建验证按 `_BUILD_VERIFIERS` 声明的入口函数调用（修复硬编码 `triton_gemm` 的缺陷）；外部归档允许安全相对 symlink，拒绝逃逸与特殊文件。
- `nvidia-cutlass-dsl==4.9.0` 固定依赖写入 `pyproject.toml` 与构建描述；`builder_digest` 记录 `cutlass_dsl` 版本。

### Data

- L9：外部候选 ByteDance-Seed/VeOmni @ `68d112c4…`（Apache-2.0）`candidate_id=6cd1be5a…` 批准，构建 `be1996d2…`（`artifact_hash=b709e00f…`）；`run_id=01a274f7…`、`record_hash=01ca061e…`、500 样本 / 5 轮、中位 `0.034576 ms`（fp16 `gemm_odd`）。失败候选/构建保留（Triton 教程候选门禁失败、VeOmni symlink/网络失败记录）。
- 基线：cuBLAS `caba9a20…` @ `c6052bf` 构建 `c141d227…`，`run_id=01a27501…`、`record_hash=045ae230…`、中位 `0.063424 ms`（fp32 `gemm_base`）；CUTLASS `7874692d…` 构建 `67d1257e…`（`artifact_hash=16f031ad…`），`run_id=01a2751b-559b…`、`record_hash=2a2eacf6…`、中位 `0.101920 ms`（fp16 `gemm_base`，含包装层开销）。同版本对比：fp32 Triton `0.060192` vs cuBLAS `0.047120 ms`；fp16 Triton `0.035552` / cuBLAS `0.024800` / CUTLASS `0.101920 ms`。
- 五组件各 1 条 500 样本 / 5 轮 fp32 RunRecord：activation `01a2794f…` `0.038128 ms`；norm `01a27959…` `0.021696 ms`；rope `01a279a4…` `0.024016 ms`；fused_gemm `01a279ac…` `0.081728 ms`；sampling `01a279af…` `0.026192 ms`。失败记录保留（旧 cuBLAS 构建、CUTLASS 缓冲复用、旧 RoPE 精度）。
- 测试：pytest 119 / vitest 11；覆盖率 pytest 75% / vitest 65.8%；7 个 recipe 冒烟 + CUTLASS 构建产物复跑 + `serve /health` 通过。

### Known limits

- 采样 v1 为确定性过滤分布，不含随机抽样与 seed 语义（L10）。
- CUTLASS 基线使用 Python/CuTe DSL 示例 + 包装层布局搬运与输出 clone，系统 nvcc 仍 12.4（不支持 sm_120）；C++ CUTLASS 构建未验证。
- 外部候选 VeOmni 受共享内存限制仅声明小 shape；外部快照不执行外部构建脚本，仅支持声明 Python 入口加载。
- 单会话 smoke 只证明链路，不构成跨会话 / 跨机稳定性；不跨组件合并排名。

## [0.5.0] - 2026-12-13

阶段 5 GEMM 扩展组件。代码提交 `534fc6b`；验收报告 `docs/记录/验收报告/阶段5-—-2026-12-13.md`。

### Added

- GEMM 组件：5 shape（`gemm_min` / `gemm_odd` / `gemm_base` / `gemm_large` / `gemm_max`）、3 dtype、6 分布；`torch.mm` 参考（禁 TF32）；`gemm_warm_v1` 协议。
- Triton GEMM 适配器（`triton_gemm@1`）与 `recipes/gemm_smoke.json`。
- 组件注册表（`components.py`）与共享输入分布（`distributions.py`）；`run` 按 manifest 组件过滤适配器。
- `/charts?component=...`、`/views` 按 `(component, impl_id, dtype)` 分组；前端组件选择器与按组件过滤的运行表。

### Changed

- GEMM 门禁使用 matrix 容差（`max_abs_diff <= atol + rtol * max|reference|`）；Attention 仍逐元素。
- 参考输出非有限值记 `skipped + reason`（当前仅 `gemm_max / boundary_values` 的 fp16 参考溢出）；`passed` 报告允许带原因的 skipped 用例。

### Data

- 候选 `triton_gemm@1` @ `534fc6b`（Apache-2.0，public）：`candidate_id=9bfa31e5…`，人工闸门 `approved`；构建 `d130187a…`（`artifact_hash=3d27ba0e…`）；`run_id=01a26dec-5903-7d4b-b8bd-2d760b82e90d`、`record_hash=7136e86d…`、500 样本 / 5 轮、中位 `0.062672 ms`、p95 `0.084816 ms`。
- 门禁：matrix 容差；fp32 / bf16 全通过，fp16 仅 `gemm_max / boundary_values` 因参考溢出记 `skipped`。

### Known limits

- 方案 A：候选为本仓库适配器，未经外部检索；外部源构建不支持。缺陷与复查见 `docs/决策台账.md` D17，跟踪项 `docs/状态.md` §8 L9。
- 单会话 smoke 只证明链路，不构成跨会话 / 跨机稳定性。

## [0.4.0] - 2026-12-12

阶段 4 检索更新闭环。代码提交 `f7a8a3a` / 测试 `fc26be9`；验收报告 `docs/记录/验收报告/阶段4-—-2026-12-12.md`。

### Added

- `warp-gauge candidate submit` / `candidate decide`：CandidateCard@1 内容寻址与幂等；GateDecision@1 人工闸门，拒绝写原因，最新决定生效。
- `warp-gauge build`：仅 approved 候选；固定 commit 源码快照、`artifact_hash`、`builder_digest`、临时目录 kernel 验证；失败 / 跳过写原因。
- `warp-gauge run --build-artifact`：只测量构建产物的最终 manifest；`lineage.build_artifact_id` / `source_commit` 回填。
- 只读 `/candidates`、`/builds` 及单项路由，沿用 `include_private` 与 404。
- 前端候选区：来源、许可、固定 commit、闸门状态 / 拒绝原因、构建状态 / 原因、`not_run`。

### Data

- FlashAttention：`b4a674a`（BSD-3-Clause）；py311/cu128 无二进制 wheel，候选被人工拒绝，pip 日志保留。
- 本地 Triton：`fc26be9`（Apache-2.0）；构建 `34d9f5c5…`，`run_id=01a26afc-131d-7b3b-a53a-002f590f5804`、`record_hash=08f95034…`、500 样本 / 5 轮、中位 0.08496 ms。
- 测试：pytest 77 / vitest 11；覆盖率 78% / 64.17%。

### Known limits

- FlashAttention 未接入；源码构建未尝试。
- 构建验证只执行一次 Triton kernel，不等于完整门禁；测量仍走 `run`。
- 仍为单机证据；不声称跨机稳定性或排名。

## [0.3.0] - 2026-12-12

阶段 3 诊断链路。代码/测试提交 `6198f3e`；验收报告 `docs/记录/验收报告/阶段3-—-2026-12-12.md`。

### Added

- `warp-gauge diagnose`：timing 父记录 → timeline / profiling 独立 RunRecord；失败记录保留。
- `cuda_events` timeline 采集（100 样本 / warmup 25）与 `DiagnosticReport@1` / `RuleHit@1` 契约；内容寻址、证据引用与归因文本。
- 规则最小集：`kernel_time_share < 0.95`、`launch_overhead_ms_per_iteration > 0.005 ms`。
- 只读 `/diagnosis`、`/diagnosis/{diag_id}`，支持 `run_id` / `impl_id` / `rule_id` 过滤与可见性。
- 前端诊断区：工具、窗口、规则命中、归因、`not_run` / `not_available`、失败运行与血缘下钻。

### Data

- 真实 `cuda_events` timeline：`run_id=01a26a3b-399a-73e6-be0e-9b9fb42ee99a`；`kernel_time_share=0.893988`、`launch_overhead=0.018165 ms/iteration`，两规则 matched。
- 验收后补装 Nsight Systems `2026.6.1` / Nsight Compute `2025.3.1`；`ncu` 实测 `_attention_fwd`：Duration 122.02 us、Occupancy 8.33%、Registers 255、Dynamic Shared Memory 65.54 KB。

### Known limits

- `nsys` / `ncu` 尚未自动接入 `diagnose`；真实报告解析列入 L8。
- WSL2 的 `ncu` 计数器权限依赖 Windows 宿主设置；安装路径与权限步骤见数据源手册 §3.3。
- profiling 数字只进诊断区，不与 timing 验收表混算；不声称跨机结论。

## [0.2.0] - 2026-12-12

阶段 2 可视化与设计系统 v1。代码提交 `4e49add`；验收报告 `docs/记录/验收报告/阶段2-—-2026-12-11.md`。

### Added

- 阶段 2：`ChartSpec@1` 图表契约与 `/charts` 只读接口；Pareto、逐实现对比、shape×dtype 热力、测量血缘、趋势稳定性、roofline 空态。
- 稳定性派生：会话 / 日期覆盖、排序反转率、Spearman / Kendall、会话 bootstrap CI；覆盖不足时为 `insufficient`。
- React 设计系统 v1 与单图 SVG 导出；公开导出过滤 private / closed。
- jsdom DOM 测试（水印、失败点、空态、导出入口）与 pytest / vitest 覆盖率。

### Data

- 4 个真实会话 × 2 实现 × 500 样本 / 5 轮，覆盖 2 个日期（2026-12-11 ×3、2026-12-12 ×1）；稳定性 `available`（反转率 0、Spearman/Kendall 1.0）。

### Known limits

- 当前仅单机 4 会话 / 2 日期；跨机稳定性未获得。
- roofline 因峰值带宽 / bytes / flops 未获得，保持 `not_available + reason`。
- 浏览器截图未采集；DOM 断言由 jsdom 提供。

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
