# 贡献指南

> **文件名**：CONTRIBUTING.md（固定，不带版本号）
> **当前版本**：v0.23 · **对应 tag**：`v0.14.0` · **生成日期**：2026-12-20
> **维护方**：Agent · **上游文档**：执行手册
> **标注约定**：已定 · 待实测 · 已否决 · `—` 空态
> **本文档唯一回答的问题**：人怎么参与、提交规范是什么
> Agent 规约见 `CODEBUDDY.md`；本文只写人参与的路径。

## 环境

- **文档与骨架校验**：Python `>=3.11,<4`；零第三方依赖。
- **平台开发**：正式测量环境锁 Python 3.11.x、Node.js 20 LTS（前端）、Docker（工具链隔离）。
- **GPU / CUDA（2026-12-11 实测，2026-12-16 补充）**：RTX 5060 Laptop 8GB、驱动 591.86、compute capability 12.0；PyTorch 2.11.0+cu128（CUDA runtime 12.8）、Triton 3.6.0（自带 `ptxas` 12.8.93）；系统 `nvcc` 为 12.4（最高 `compute_90`，**不支持 sm_120**，PyTorch / Triton 不依赖它）；本地 CUDA 源码构建需隔离 CUDA >=12.8 工具链，用 `WARP_GAUGE_CUDA_HOME` 指向含 `bin/nvcc` 且支持 `compute_120` 的前缀（阶段 9 实测 `tmp/stage8-runs/l1/cuda128-conda`，`nvcc` 12.8.93）；CUTLASS 基线走 Python/CuTe DSL，固定依赖 `nvidia-cutlass-dsl==4.9.0`（`pip install -e '.[cutlass]'`），C++ CUTLASS 需另装隔离 CUDA 12.8 工具链。Nsight Systems `2026.6.1` 与 Nsight Compute `2025.3.1` 已装在当前 WSL 用户的 `~/.local/opt`，入口 `~/.local/bin/nsys` / `~/.local/bin/ncu`；`ncu` 需 Windows 宿主开启 GPU 性能计数器权限。
- **凭据**：API token / 云凭据只放仓库外环境文件；不提交、不进日志、不进报告。

## 运行与测试

```bash
# 文档与骨架完整校验（零依赖；需负责人本地输入件）
python tests/check_docs.py

# 新鲜 clone / CI 校验（显式跳过未入库输入件）
CI=1 python tests/check_docs.py

# Python 3.11 测量环境
python3.11 -m venv .venv
.venv/bin/python -m pip install -e '.[dev]'
.venv/bin/python -m pip install torch --index-url https://download.pytorch.org/whl/cu128
.venv/bin/python -m pip install -e '.[cutlass]'  # 可选：CUTLASS CuTe DSL 基线（固定 4.9.0）

# 全部测试
.venv/bin/python -m pytest tests/ -q

# 覆盖率
.venv/bin/python -m pytest --cov=warp_gauge --cov-report=term-missing tests/ -q

# 前端单元测试 / 覆盖率 / 构建 / 浏览器级 E2E
npm --prefix web test
npm --prefix web run coverage
npm --prefix web run build
WG_BROWSER_LIBS=/path/to/chromium-libs npm --prefix web run test:e2e
# 阶段 16 真实构建证据（工作数据自动从 WG_E2E_DATA 复制，不写历史证据）
WARP_GAUGE_CUDA_HOME=/path/to/cuda-12.8-prefix WG_E2E_EXPECT_REAL_BUILD=1 WG_E2E_EVIDENCE=$PWD/tmp/stage16-evidence/browser npm --prefix web run test:e2e

# 单个测试文件
.venv/bin/python -m pytest tests/test_docs.py -q
.venv/bin/python -m pytest tests/test_sources.py -q
.venv/bin/python -m pytest tests/test_revisions.py -q
.venv/bin/python -m pytest tests/test_previews.py -q
.venv/bin/python -m pytest tests/test_evaluations.py -q

# 单个测试用例
.venv/bin/python -m pytest tests/test_docs.py::test_bootstrap_docs_complete -q

# 环境探测 / 单会话真实运行 / 只读 API
.venv/bin/warp-gauge probe
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/gemm_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/activation_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/norm_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/rope_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/fused_gemm_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/sampling_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/sampling_v2_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/kv_cache_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/quantization_smoke.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/moe_smoke.json --data tmp/runs
.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool cuda_events
.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool nsys
.venv/bin/warp-gauge diagnose --recipe recipes/attention_smoke.json --data tmp/runs --parent-run <run_id> --tool ncu
.venv/bin/warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000

# 候选 → 人工闸门 → 隔离构建 → 只测量该构建
.venv/bin/warp-gauge candidate submit --file <candidate.json> --data tmp/runs
.venv/bin/warp-gauge candidate decide --candidate-id <id> --decision approved --by <name> --data tmp/runs
.venv/bin/warp-gauge build --candidate-id <id> --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs --build-artifact <build_id>

# 本地 CUDA 源码模式（隔离 CUDA >=12.8；示例 SiLU / GEMM，候选默认 private）
WARP_GAUGE_CUDA_HOME=/path/to/cuda-12.8-prefix .venv/bin/warp-gauge build --candidate-id <id> --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/activation_smoke.json --data tmp/runs --build-artifact <id>
.venv/bin/warp-gauge run --recipe recipes/local_cuda_gemm_smoke.json --data tmp/runs --build-artifact <id>
# FlashAttention forward-only 受控准备（固定 sdist sha256；bf16）
python examples/local_cuda/prepare_flash_attention_forward.py <flash_attn-2.8.3.post2.tar.gz> tmp/stage9-runs/flash-forward-src
.venv/bin/warp-gauge candidate submit --file examples/local_cuda/flash_attention_forward_candidate.json --data tmp/runs
.venv/bin/warp-gauge run --recipe recipes/attention_bf16_smoke.json --data tmp/runs --build-artifact <id>

# 只读源码 API（前端默认简洁版；?mode=detailed 回详细版）
curl 'http://127.0.0.1:8000/sources?component=attention&include_private=true'
curl 'http://127.0.0.1:8000/sources/<impl_id>/file?path=<relative_path>&include_private=true'

# 前端（Node 20）
npm --prefix web ci
npm --prefix web test
npm --prefix web run coverage
npm --prefix web run build
```

> 正确性门禁不可跳过；`run` 只会对通过门禁的候选计时；门禁按 manifest `dtype_support` / `shape_constraints` 将未声明项记 `skipped + reason`（不计通过、不阻断已声明项）。诊断运行必须引用已成功的 timing 父记录；`diagnose --tool nsys|ncu` 自动调用 PATH 或 `~/.local/bin` 中的 Nsight CLI 并解析真实指标，工具缺失 / 权限不足 / 超时 / 解析失败保留 `not_available + reason`，不伪造版本、权限或归因；`cuda_events` 行为保持不变。外部固定 commit 候选支持 GitHub tarball 或 `github_files` 声明文件快照，`build` / `run` 需网络访问 `api.github.com`；不执行外部仓库构建脚本。本地 CUDA 候选通过 `extensions.local_cuda` 声明：源码模式只执行固定 nvcc 编译/链接调用（隔离 CUDA >=12.8，不执行外部 `setup.py` / shell 脚本），记录源码/包含目录快照 hash、工具链、编译参数、产物 hash、builder digest 与失败日志；二进制模式校验 `.so` hash、ELF、`PyInit_*` 与冒烟加载，标注 `binary_only_weaker`；候选默认 `visibility=private`，仍须人工 `approved`；首批支持 `attention` / `gemm` / `activation` 调用约定。FlashAttention 仅 forward-only head_dim 64 bf16 受控构建通过门禁，fp16 在 `mha_base / large_magnitude` 未过门禁且未放宽阈值；backward / dropout / alibi / softcap / local / 其他 head dim 被裁剪。采样 v1 仅做确定性过滤分布（无随机抽样 / seed）；采样 v2 使用 seed 确定性 uniforms 进入 input trace，参考 / Triton 做确定性逆 CDF one-hot 采样。KV cache 为 out-of-place 连续追加（不修改输入缓存，paged / in-place 留待 v2）；量化参考为 INT8 对称 per-tensor 动态 W8A8 量化数学参考（非未量化 fp32 GEMM；非对称 / per-channel / FP8 / INT4 留待后续）；MoE 为 top-k 路由 + 专家加权累加（无容量丢弃，并列按专家索引升序；容量因子 / token drop 留待 v2）。CI 模式只用于无未入库输入件的环境，不替代负责人本地完整校验。

## 门禁

- 测试全绿；文档校验通过。
- 候选必须由人工闸门 `approved` 才能构建；拒绝必须写原因，不自动批准，不把 `pending` 当通过。
- 不伪造固定 commit、构建产物 hash、builder digest 或安装成功；拒绝 / 失败 / 跳过记录保留且可见。
- 源码修订不可变、内容寻址、幂等且不覆盖旧修订/源码；调试预览明确非正式（`formal=false`、`not_recorded=true`），绝不写正式 `RunRecord`/图表/导出；正式评测必须由人工提供确认人，不自动批准候选、不跳过门禁；人工标注追加保存，未标注显示「待标注」。
- 不伪造外部源 commit / 源码快照 hash；外部源码只按固定 commit 获取，快照 hash 与 builder digest 可复核；不执行外部仓库构建脚本。
- 门禁按 manifest 声明跳过不支持 dtype / shape 时必须记 `skipped + reason`，不得把 skipped 当通过，也不得为通过而放宽容差。
- 构建成功不等于测量通过；仍须完整正确性门禁与真实 timing run。
- 可视化改动必须有 DOM / 浏览器级断言，至少覆盖图表水印、失败点、空态与导出入口；Playwright 浏览器级 E2E（`npm --prefix web run test:e2e`）覆盖真实证据页面、主题、桌面/移动首屏几何与响应式、构建日志查看/下载、公开报告（含真实 `/views` 测量摘要 + 内联 SVG、公开空态与本地私有过滤提示）与独立可读 SVG 导出（公开数据流）、规则引导单开手风琴与复测链接、图表点/单元格下钻、诊断命中规则引导、全私有数据公开 SVG 导出阻止提示、简洁版只读源码/本地 CUDA 草稿/单图表与阶段 16 草稿→保存修订→非正式预览→人工确认正式评测→人工标注闭环（真实构建证据用 `WG_E2E_EXPECT_REAL_BUILD=1`；E2E 工作副本默认从 `WG_E2E_DATA` 复制到 `WG_E2E_WORK_DATA`，不写历史证据）；空态/错误态/失败态/部分失败态用 route fixture；21 张视觉回归基线在 `web/e2e/baselines/`（16 详细 + 4 简洁 + 1 阶段 16），按 Canvas 像素容差比较（`WG_VISUAL_TOLERANCE` 默认 0.003），新证据在 `tmp/stage16-evidence/browser/`，不覆盖历史证据。
- 前端公开导出（单图 SVG 与 HTML 报告）必须过滤 private / closed；报告从公开 API 生成，包含 run_id / record_hash / chart_id 与失败点，不把私有源码 / 二进制或私有实现写入公开报告。
- 图表不得截断坐标轴、省略误差棒、只画中位数或隐藏失败点；公开导出必须过滤 private / closed。
- 稳定性不足必须写 `insufficient`，不得用单会话 / 单日期或估算补齐排序、相关性或 CI。
- 诊断运行与 timing 运行分列；timeline / profiling 数字不得进入验收对比表；`nsys` / `ncu` 未获得时写 `not_available + reason`，不得伪造版本、计数器权限或归因。
- 涉及测量 / 正确性 / 诊断的改动，必须有**真实运行证据**（非空输出、run_id / 路径 / 时间），单测通过不等于功能跑过。
- 失败 / 中断运行保留，不删除、不伪造成成功。
- 数字标来源：实测 / 推算 / 外部参考分列；未获得写「未获得 + 原因」。
- 不把作者声称值写入验收结论。
- 不为了让测试通过而放宽阈值或改断言；阈值不可达就报告并重新实测定值。

## 提交规范

- **一个 commit 一类改动**：`feat` / `fix` / `test` / `docs` / `chore` 分开。
- 按路径显式 `git add`，不用 `git add -A`。
- 禁止 `git clean -fd`；删除先列清单、等确认。
- tag 只由代码里程碑触发；纯文档刷新不打 tag；tag 指向代码提交。
- 代码、配置、CLI 输出、字段名用英文；说明文档用中文。
- 不提交编译产物、大模型权重、原始运行目录、`.env`；忽略规则见 `.gitignore`。

## 贡献一个实现 / 功能

目标契约（阶段 1 已实现最小版本）：**一个实现 = 一份 `ImplementationManifest` + 一份构建描述 + 一组冒烟输入 + 一个适配器入口**。

- Manifest 必填：名称、组件、语言、可见性、许可、dtype / shape / 对齐约束、构建依赖、来源 URL、固定 commit、编译产物标识。
- 候选入口：先提交 `CandidateCard`（声称值标 `unreproduced`），由人工闸门 `approved` 后执行 `build`；不得绕过闸门或伪造构建产物。
- `BuildArtifact` 至少记录固定 commit、`builder_digest`、`artifact_hash`、`build_mode` 与构建状态；失败 / 跳过必须写原因。
- `run --build-artifact` 只测量构建产物的最终 manifest；构建成功仍须通过正确性门禁。
- 新增组件：枚举值 + 组件模块（shape / 参考 / 容差 / 输入生成）+ 候选适配器 + 协议 + 冒烟 recipe；不改测量与记录契约；组件间不合并排名。当前组件模块：`correctness.py`（attention）、`gemm.py`、`activation.py`、`norm.py`、`rope.py`、`fused_gemm.py`、`sampling.py`、`sampling_v2.py`、`kv_cache.py`、`quantization.py`、`moe.py`；本地适配器位于 `adapters/triton_*.py`，构建验证需在 `retrieval.py` 的 `_BUILD_VERIFIERS` 登记。
- 新增实现：在对应组件注册 shape / 参考 / 容差 / 调用约定，在 `adapters/` 加 manifest 工厂与 `invoke`，并补 `build` 验证器；外部固定 commit 候选需在候选卡 `extensions` 声明 `entry_path` / `entry_function` / `component` / `call_style` / `language` / `dtype_support` / `shape_constraints` / `license_text_ref`（可选 `source_mode` / `include_paths`）。本地 CUDA 候选在 `extensions.local_cuda` 声明模式 / 入口 / 源文件或二进制度 / dtype / shape；示例见 `examples/local_cuda/`，路径安全、hash、失败日志与入口适配在 `src/warp_gauge/local_cuda.py`，测试见 `tests/test_local_cuda.py`。
- API 只读：除既有 `/runs` `/views` `/charts` `/diagnosis` `/manifests` `/environment` `/candidates` `/builds` 外，阶段 9 新增 `/coverage` 组件覆盖地图（只读派生、可见性过滤），阶段 10 新增 `/builds/{build_artifact_id}/log` 只读构建日志（`available/content/size_bytes/truncated/visibility`，私有不带 `include_private` 404，缺失日志返回 `available=false`，不暴露源码/二进制）；前端 UI 门面与规则引导、公开报告导出位于 `web/src/App.tsx` / `CoverageMap.tsx` / `guidance.ts` / `report.ts` / `export.ts` / `charts.tsx` / `chartUtils.ts` / `constants.ts` / `api.ts` / `clipboard.ts` / `panels/` / `styles.css`，浏览器 E2E 位于 `web/e2e/ui.e2e.mjs`；测试见 `web/src/App.test.tsx`、`web/src/charts.test.tsx`、`web/src/chartUtils.test.ts`、`web/src/report.test.ts`、`web/src/export.test.ts`、`tests/test_api.py`。
- 契约变更视为破坏性变更，需迁移说明与契约测试。阶段 9 为 `binary` 预构建 manifest 增加受限例外：`extensions.prebuild=true` 时允许 `build_artifact_id=null`；最终 binary manifest 仍必须回指构建产物。阶段 9 后遗留取舍见 `docs/决策台账.md` D18 与 `docs/状态.md` §8 L12–L19（继续开发，不静默删除）。

## 文档分工

| 想回答的问题 | 去哪 |
|---|---|
| 我要什么、哪些已拍板 | `docs/参考/原始需求.md` |
| 为什么这么定、代价、推翻判据 | `docs/决策台账.md` |
| 系统长什么样、为什么 | `docs/设计方案.md` |
| 怎么干活、红线、DoD、验收 | `docs/执行手册.md` |
| 文档版本 ↔ tag | `docs/文档维护日志.md` |
| 现在到哪、下一步 | `docs/状态.md` |
| 在仓库里干活守什么 | `CODEBUDDY.md` |

> 同一结论只有一处权威；其余引用，不复制。新增文档前先问：现有哪份文档回答不了它的问题？谁维护？何时作废？
