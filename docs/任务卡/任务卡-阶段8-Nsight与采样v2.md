# 阶段 8 任务卡：L8 Nsight 自动接入 + L10 采样 v2 + 项目收尾

> **状态**：待执行（范围与口径已确认，2026-12-15；待 `/start`）
> 自包含。执行完**停下**，输出验收报告，**不要开始下一阶段**。
> 以这一份为准，上一版作废。
> 上行：阶段 7 验收报告八段原文 + tag `v0.7.0` + 冲突报告（如有）。
> 预期代码 tag：`v0.8.0`；仅 `/end` 在代码里程碑全绿后处理，执行期间不打 tag。

## 0. 开工前读什么（点名到章节，禁止全量读长文档）

- `docs/状态.md` 全文——确认阶段 8 为当前阶段、阶段 7 已收尾（tag `v0.7.0`）、本卡为最新待执行卡。
- `docs/记录/验收报告/阶段7-—-2026-12-15.md` 全文——确认阶段 7 交付（KV cache / 量化 / MoE）与遗留。
- `docs/设计方案.md` §2、§3、§4、§5.1、§5.2、§7、§8、§10——系统分层、契约、数据流、门禁、模块地图、版本锁与里程碑。
- `docs/决策台账.md` D3、D8、D11、D13、D15、D17——组件优先级、硬件与云端预算、契约、里程碑、版本锁与候选接入。
- `docs/执行手册.md` §4–§7、§10——红线、DoD、验收模板、任务卡骨架与结项审查。
- `CODEBUDDY.md` §0–§5——命令、冲突、模块地图与改哪跑什么。
- `docs/状态.md` §8 L1、L2、L3、L4、L5、L6、L7、L8、L9、L10、L11——遗留项关闭条件与处置。
- `README.md` / `CONTRIBUTING.md` 的运行、门禁与贡献入口章节。

**已确认范围与顺序（负责人 2026-12-15 采纳建议）**：

1. **范围与顺序**：阶段 8 按「L8 Nsight 自动接入 → L10 采样 v2 随机抽样与 seed → 通信 / 多卡遗留登记 → L1 FlashAttention 限时可行性验证 → 项目收尾前 L7 结项审查」执行；不改测量 / 记录核心契约，不跨组件合并排名。
2. **通信 / 多卡**：**不申请云端多卡**；本地 RTX 5060 单卡不伪造多卡 / 通信结果；不实现通信 / 多卡组件；登记为遗留项 L11 继续遗留（原因与关闭条件见 `docs/状态.md` §8）。
3. **L8（Nsight 自动接入）纳入并做完整**：`diagnose --tool nsys|ncu` 自动调用、解析指标并落 DiagnosticReport / RuleHit；失败 / 未安装 / 权限不足保留 `not_available + reason`；补契约 / API / 前端测试与真实运行证据。
4. **L10（采样 v2 随机抽样与 seed）纳入并做完整**：采用「随机数 uniforms 由 seed 确定性生成并作为输入张量进入 input trace；参考与 Triton 对同一 `logits + uniforms` 做确定性逆 CDF / Gumbel-max 采样」契约，复用现有逐元素 / matrix 门禁与确定性检测；保持 sampling v1 行为与记录不回归。
5. **L1（FlashAttention）**：做一次限时可行性验证：先检查是否有支持 Python 3.11 / cu128 / sm_120 的官方 wheel；若无，再评估安装隔离 CUDA 12.8 工具链与源码编译的可行性；如需扩展构建契约或执行外部构建脚本，先停下请负责人裁决。成功则走 candidate → 人工闸门 → build → 门禁 → timing；失败保留完整日志与原因，继续登记 L1。
6. **L4（`datasets/`）**：继续遗留，不建空壳；触发条件为出现外部真实输入 trace / 数据集回归需求，并让代码实际引用。
7. **L2 / L3 / L5 / L6 / L9**：保持关闭、不重开；残留缺口（浏览器截图、跨机稳定性、Nsight 自动解析归 L8、覆盖率深度、C++ CUTLASS 工具链）如实登记，不在阶段 8 重复实现。
8. **L7 结项审查**：不是阶段 8 普通实现子项，而是**项目最后一个阶段收尾前 / 宣布项目完成前**的收尾门禁（按 `docs/执行手册.md` §10 执行）；若阶段 8 为最后阶段，则在阶段 8 `/end` 完成后、宣布完成前执行；输出结项审查报告并获负责人确认，未完成不得宣布项目完成。

## 1. 本阶段在做什么（一句话 + 数据流）

完成 L8 Nsight 自动接入与 L10 采样 v2 随机抽样 / seed 的最小端到端，登记通信 / 多卡继续遗留，对 L1 FlashAttention 做限时可行性验证；在项目最后阶段收尾前完成 L7 结项审查；不改测量 / 记录核心契约，不跨组件合并排名。

数据流：诊断运行 → `diagnose --tool nsys|ncu` 自动采集 / 解析 → DiagnosticReport / RuleHit → `/diagnosis` → 前端诊断区；采样 v2：seed → 确定性 uniforms 输入（input trace）→ 参考 / 候选 → 正确性门禁 → `sampling_v2_warm_v1` timing RunRecord → ViewMetric → ChartSpec → `/charts?component=sampling` → 前端；结项：全部阶段验收报告 → 结项审查报告 → 负责人确认。

## 2. 子项与任务清单

### 2.0 范围确认（已完成）

- [x] 负责人确认阶段 8 范围与顺序（L8 → L10 → 通信 / 多卡遗留登记 → L1 限时可行性验证；L7 在项目最后阶段收尾前执行）。
- [x] 负责人确认通信 / 多卡不申请云端多卡、不伪造多卡结果，登记继续遗留（L11）。
- [x] 负责人确认 L8 / L10 纳入并做完整，L1 做限时可行性验证，L4 继续遗留，L2 / L3 / L5 / L6 / L9 保持关闭。

### 2.1 已确认口径

#### L8 Nsight 自动接入

- `warp-gauge diagnose --recipe <recipe> --data <data> --parent-run <run_id> --tool nsys|ncu` 自动调用已安装的 `nsys` / `ncu`（PATH 或 `~/.local/bin`），采集并解析真实指标写入 DiagnosticReport / RuleHit，保留 timeline / profiling 与 timing 分列，不把诊断数字写入验收对比表。
- 工具缺失、权限不足、命令失败、超时或解析失败必须保留 `not_available + reason`（或失败记录），不伪造版本、计数器权限或归因；保留现有 `cuda_events` 行为。
- 测试：CLI 调用 / 解析用可复现 mock（不依赖网络 / GPU），并保留一次真实运行证据；API `/diagnosis` 与前端诊断区兼容，必要时扩展字段并补契约 / API / 前端测试。

#### L10 采样 v2 随机抽样与 seed

- **seed / RNG 契约**：随机数 uniforms 由 seed 确定性生成并作为输入张量进入 input trace（`ShapeMatrix.seed` / `input_trace_hash` 记录）；参考与 Triton 对同一 `logits + uniforms` 做确定性逆 CDF / Gumbel-max 采样；输出为可比较的浮点分布 / one-hot（逐元素或 matrix 容差可比），门禁复用逐元素 / matrix 容差、确定性、捷径检测。
- **独立矩阵（5 shape，不复用 sampling v1 矩阵）**：

| shape_id | B | V | temperature | top_k | top_p |
|---|---:|---:|---:|---:|---:|
| `sample_v2_min` | 1 | 16 | 1.0 | 0 | 1.0 |
| `sample_v2_odd` | 3 | 33 | 0.9 | 5 | 1.0 |
| `sample_v2_topk` | 5 | 257 | 1.1 | 8 | 1.0 |
| `sample_v2_topp` | 4 | 768 | 0.8 | 0 | 0.9 |
| `sample_v2_mixed` | 8 | 2048 | 1.2 | 32 | 0.85 |

- dtype / 容差：fp32 / fp16 / bf16；fp32 1e-4/1e-4、fp16 1e-3/1e-3、bf16 1e-2/1e-2；分布共享 6 种确定性分布（输入含确定性 uniforms）。
- 候选 / 协议：本地 Triton 候选 `triton_sampling_v2@1`（或等价独立版本，需在 adapter 注册与 `_BUILD_VERIFIERS` 登记）；协议 `sampling_v2_warm_v1`（25 warmup + 100 样本 × 5 轮，CUDA events，轮换）；recipe `recipes/sampling_v2_smoke.json`。
- 保持 sampling v1 的形状、参考、协议、记录与 API / 前端组件隔离不回归。

#### 通信 / 多卡遗留登记（L11）

- 负责人 2026-12-15 确认：不申请云端多卡；本地 RTX 5060 8GB 单卡无法获得真实多卡拓扑 / 通信开销 / 加速比，不伪造、不用单卡冒充多卡。
- 阶段 8 不实现通信 / 多卡组件；在 `docs/状态.md` §8 登记 L11（现状 / 原因 / 关闭条件 / 目标阶段），并在验收报告与结项审查中如实说明。

#### L1 FlashAttention 限时可行性验证

- 先查官方 / PyPI 是否存在支持 Python 3.11 / cu128 / sm_120 的 FlashAttention wheel；若有，按固定 commit + 许可 + candidate → 人工闸门 → build → 门禁 → timing 接入。
- 若无，评估安装隔离 CUDA 12.8 工具链并源码编译的可行性；注意现有规则不执行外部仓库构建脚本，若需要扩展构建契约 / 允许受控构建流程，先停下请负责人裁决，不擅自改契约。
- 无论成功或失败，保留命令 / 日志 / 版本 / 原因；失败则继续登记 L1，不伪造安装或性能。

#### L4 `datasets/` 与已关闭项

- L4 继续遗留：当前无外部输入 trace 消费者；矩阵由组件模块单一定义，`distributions.py` 确定性生成 + `input_trace_hash` 记录；不建空壳、不制造双份真值。触发条件：出现外部真实输入 trace / 数据集回归需求，并让代码实际引用。
- L2 / L3 / L5 / L6 / L9 保持关闭、不重开；残留缺口（浏览器截图、跨机稳定性、Nsight 自动解析归 L8、覆盖率深度、C++ CUTLASS 工具链）在状态 §8 与结项审查中如实登记，不在阶段 8 重复实现。

### 2.2 实施清单

- [ ] L8：`diagnose --tool nsys|ncu` 自动调用 / 解析 → DiagnosticReport / RuleHit；失败 / 权限 / 工具缺失 `not_available + reason`；契约 / API / 前端测试与真实运行证据。
- [ ] L10：采样 v2 独立矩阵 / seed 契约 / 参考 / 候选 / 门禁 / 协议 / recipe / 真实 `run` / API / 前端 component 隔离 / 测试；sampling v1 不回归。
- [ ] 通信 / 多卡：`docs/状态.md` §8 新增 L11 记录（负责人决定、原因、关闭条件、再评估信号）；无伪造结果。
- [ ] L1：完成限时可行性验证（wheel 检查 / 源码编译前置评估），记录证据与结论；成功则接入，失败则继续遗留。
- [ ] L2 / L3 / L5 / L6 / L9：保持关闭证据与残留缺口记录，不重开。
- [ ] 保持阶段 1–7 的 Attention、GEMM、融合 GEMM、Norm、RoPE、激活、采样 v1、KV cache、量化、MoE、诊断、外部构建、检索 / 构建链路不回归；候选与诊断数字不进入验收对比表。
- [ ] 更新 README / CONTRIBUTING / CODEBUDDY / 状态 / 数据源手册 / 功能总览 / 开发日志 / 成本预算 / CHANGELOG / 文档维护日志 / 验收报告索引的组件清单、命令、空态与遗留登记。

### 2.3 L7 结项审查（项目最后阶段收尾前必做）

- [ ] 按 `docs/执行手册.md` §10 在项目最后一个阶段 `/end` 完成后、宣布项目完成前逐份分析 `docs/记录/验收报告/` 下所有阶段验收报告（阶段 -1、0、1、2、3、4、5、6、7 及本阶段报告），不得只汇总标题或只看最新一份。
- [ ] 每份核对：DoD 逐项结果与证据一致；⚠️ / ❌ 有原因与再评估信号；真实运行证据非空且不是单测冒充；没有把估算当实测、把 `skipped` 当接入、把单会话当稳定性。
- [ ] 跨报告核对：阶段号、tag、代码提交、日期、关键数字与 `docs/文档维护日志.md`、`docs/状态.md`、`CHANGELOG.md` 一致；后一阶段是否关闭前一阶段遗留。
- [ ] 逐项核对 `docs/状态.md` §8 遗留项（L1–L11）：每项标「已关闭 / 转移到下一阶段 / 接受不关闭」；接受不关闭需负责人确认；不得静默删除或遗忘。
- [ ] 输出《结项审查报告》到 `docs/记录/验收报告/结项审查-YYYY-MM-DD.md`（问题清单、矛盾、缺口、处置、未关闭遗留项与负责人确认）；会话与归档文件同文；获负责人确认。
- [ ] 仅在审查通过且负责人确认后，才写结项正文、把状态置为维护态、宣布项目完成。

**交付目标命令（实施时补全 recipe 路径，必须原样可跑）**：

```bash
python -m pytest tests/ -q
python tests/check_docs.py
warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool nsys
warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool ncu
warp-gauge run --recipe recipes/sampling_v2_smoke.json --data tmp/runs
warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000
npm --prefix web test
npm --prefix web run build
```

结项审查输出：`docs/记录/验收报告/结项审查-YYYY-MM-DD.md`（随最后阶段收尾文档提交）。

## 3. 红线（本阶段特有的禁止项）

- 不伪造多卡 / 通信硬件、拓扑、带宽、通信量或加速比；未获得写「未获得 + 原因」；不用单卡结果冒充多卡 / 通信融合。
- 不伪造 Nsight 版本、计数器权限、指标或归因；失败 / 未安装 / 权限不足必须保留 `not_available + reason`。
- 不把随机采样写成未定义 seed 的随机结果；不引入不可复现的统计门禁；seed 契约必须进入 input trace 与门禁。
- 不跳过 L7 结项审查；不得以「各阶段都收过尾」代替；审查未通过不得宣布项目完成。
- 不沿用其他组件的 shape、容差或分布冒充新组件；每个组件独立矩阵 / 参考 / 容差 / 候选 / 真实运行。
- 不伪造固定 commit、源码快照 hash、构建产物 hash、builder digest 或指标；未获得写「未获得 + 原因」。
- 不自动批准候选；不删除失败 / 中断 / 拒绝 / skipped 记录；不执行外部仓库构建脚本；扩展构建契约先停下请负责人裁决。
- 不在 `/end` 前打 tag；不开始下一阶段。

## 4. DoD（可勾选，含真实运行证据要求）

- [ ] 阶段 8 范围与口径经负责人确认并写入本卡（已完成 2026-12-15）；通信 / 多卡登记 L11 继续遗留，不伪造结果。
- [ ] L8 完成：`diagnose --tool nsys|ncu` 自动采集 / 解析并落 DiagnosticReport / RuleHit；失败回退 `not_available + reason`；契约 / API / 前端测试通过且有真实运行证据。
- [ ] L10 完成：采样 v2 seed 契约、独立矩阵 / 参考 / 候选 / 门禁 / 协议 / 真实 timing RunRecord / API / 前端隔离 / 测试；sampling v1 不回归。
- [ ] L1 限时可行性验证完成并记录证据；成功则接入，失败则继续遗留并写明原因与再评估信号。
- [ ] L4 继续遗留（不建空壳）；L2 / L3 / L5 / L6 / L9 保持关闭证据与残留缺口记录。
- [ ] 不跨组件排名；诊断 / 剖析数字不进验收对比表；基线与自研实现分列。
- [ ] 组件 / 运行 / 视图 / 图表 / API / 前端测试通过；覆盖率记录或写明「未采集 + 原因」。
- [ ] L7 结项审查报告已归档到 `docs/记录/验收报告/`，逐份分析全部阶段验收报告，遗留项逐项核对，获负责人确认；未在审查通过前宣布完成。
- [ ] 文档与实际命令、组件清单、空态一致；无编造指标。
- [ ] 八段验收报告归档；未打执行期 tag，未开始下一阶段。

## 5. 冲突处理

本卡与文档 / 代码冲突 → 停下 + 引双方原文上报，不得自行取舍。高优先级文档没说、低优先级有规定 → 按低优先级执行并在报告注明来源。

## 6. Agent 有异议可直接提

本声明不因版本迭代删除。异议单列提出，不必先停下；不得把异议自行消化成「不用改」。

## 7. 输出

按验收报告八段在会话输出并归档到 `docs/记录/验收报告/`；会话与文件同文。DoD 结果只用 ✅ / ❌ / ⚠️ 图形，⚠️ / ❌ 在说明列写原因。输出后**停下**，等负责人 `/end`；不执行 `/clear` `/init` `/start`，不开始下一阶段。
