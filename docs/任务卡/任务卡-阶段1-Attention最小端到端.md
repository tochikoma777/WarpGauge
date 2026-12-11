# 阶段 1 任务卡：Attention 最小端到端

> **状态**：待执行
> 自包含。执行完**停下**，输出验收报告，**不要开始下一阶段**。
> 以这一份为准，上一版作废。
> 上行：验收报告八段原文 + tag 名 + 冲突报告（如有）。
> 预期代码 tag：`v0.1.0`；仅 `/end` 在代码里程碑全绿后处理，执行期间不打 tag。

## 0. 开工前读什么（点名到章节，禁止全量读长文档）

- `docs/状态.md` 全文——确认当前阶段 = 阶段 1、上一阶段已收尾、本卡为最新待执行卡。
- `docs/记录/验收报告/阶段0-—-2026-12-11.md` 全文——确认阶段 0 交付与遗留项。
- `docs/设计方案.md` §2–§5、§7–§10——分层、`@1` 契约、数据流、Attention 门禁、`attention_warm_v1`、模块与版本锁。
- `docs/决策台账.md` D3 / D5 / D10 / D11 / D13 / D15——范围、三类运行分离、复现、契约、里程碑与版本锁理由。
- `docs/执行手册.md` §4–§7——红线、DoD、验收模板与本卡结构。
- `CODEBUDDY.md` §0–§5——命令、冲突、模块地图与改哪跑什么。
- `README.md` / `CONTRIBUTING.md` 的运行与门禁章节——保持人读命令和实际实现一致。

## 1. 本阶段在做什么（一句话 + 数据流）

在本地 RTX 5060 8GB 目标机实现 **Attention 最小端到端**：PyTorch SDPA fp32 参考 + Triton 候选 +（可安装时）FlashAttention，跑通正确性门禁、固定协议计时、不可变记录、只读派生与最小 API / UI；不做完整诊断、检索更新或完整设计系统。

数据流：环境探测与精确锁版 → ImplementationManifest / BuildArtifact / EnvironmentFingerprint → 5 shape × 支持 dtype × 6 分布的 CorrectnessReport → `attention_warm_v1` 单会话协议冒烟 → append-only RunRecord → ViewMetric → FastAPI 读取 → React 展示同一 `record_hash` → 真实证据与验收报告 → 停下。

## 2. 任务清单（可勾选）

- [ ] 按设计方案 §8 执行目标机探测，将真实返回写入 `docs/记录/数据源手册.md`；锁定 Python 3.11.x、Node 20.x、PyTorch / Triton / CUDA 等实际兼容版本，保存 Python freeze、前端 lockfile 与可获得的镜像 digest。未获得项保留原因，不填估算。
- [ ] 建立 `src/warp_gauge/`、`web/`、`recipes/`、`datasets/` 的实际最小实现与测试，不建无用途空壳；更新 `pyproject.toml` 暴露 `warp-gauge` console script。
- [ ] 实现 `@1` 核心 / 辅助契约、RFC 8785 canonical JSON、SHA-256 内容 ID、字段校验、冲突与幂等语义；每个失败规则配测试，包含未知字段、非有限数、重复 ID 不同 payload、ArtifactRef 越界与 hash 不符。
- [ ] 接入 PyTorch SDPA math 参考与 Triton 候选；公开实现登记来源 URL、完整 commit、许可原文引用与适配器版本。FlashAttention 仅在兼容且可安装时接入；失败保留日志并标 `skipped + reason`，不得静默消失。
- [ ] 实现设计方案 §5.1 的 5 个 shape、6 个分布与 fp32 / fp16 / bf16 支持矩阵；执行逐元素容差、NaN / Inf、3 次逐位确定性与 Q / K / V / mask 扰动捷径检测。每个检查点有故意失败测试；不得因候选失败放宽阈值。
- [ ] 实现 `attention_warm_v1`：每轮 25 次 warmup、100 次计时、每会话 5 轮、按 impl_id 轮换顺序、CUDA events、全部原始样本落盘。本阶段至少真实跑 1 个会话；不足 3 会话 / 2 日期时，跨会话稳定性指标必须为 `insufficient`，只能称协议冒烟。
- [ ] 实现 append-only RunRecord、内容寻址 ArtifactRef、完整血缘与失败 / 中断 / 跳过记录；用故意失败或受控中断证明旧记录不更新、不删除，失败样本不混入延迟分布。
- [ ] 实现 ViewMetric 的 median / p95 / IQR / MAD / 95% round bootstrap、comparability group 与来源 hashes；从同一 RunRecord 重建必须得到相同 `view_id` 和值，派生结果不得回写 RunRecord。
- [ ] 实现最小 FastAPI 只读接口：运行列表、单运行详情、按 comparability group 查询 ViewMetric；错误语义与契约一致，私有记录有可见性过滤测试。
- [ ] 实现最小 React / Vite / TypeScript 页面：实现对比表、shape/dtype 状态、单点血缘与失败原因；显示环境、协议、shape/dtype 水印及离散度，不隐藏失败点。页面与 API 必须消费同一记录，不硬编码演示数据。
- [ ] 更新 README / CONTRIBUTING / CODEBUDDY 的实际命令、状态与空态；补单元 / 集成 / 冒烟测试和非 GPU CI，GPU 未跑不得用 mock 冒充真实运行。

**本阶段交付目标命令（当前尚不存在；实现后必须原样可跑）**：

```bash
python -m pip install -e '.[dev]'
python -m pytest tests/ -q
warp-gauge probe
warp-gauge run --recipe recipes/attention_smoke.json
warp-gauge serve --data tmp/runs --host 127.0.0.1 --port 8000
npm --prefix web ci
npm --prefix web test -- --run
npm --prefix web run build
npm --prefix web run dev -- --host 127.0.0.1
```

`warp-gauge probe` 输出实际环境与未获得原因；`run` 输出非空 `run_id`、运行目录、`record_hash`、门禁与样本计数；`serve` 只绑定本机，前端默认读取该 API。若最终采用其他命令，必须先改本卡与设计方案并说明迁移，不得在报告中替换为未验收命令。

## 3. 红线（本阶段特有的禁止项）

- 未过正确性门禁不得计时入结论；mock / CPU 结果不得冒充 RTX 5060 真实运行。
- 单会话只能证明协议链路，不得声称跨日稳定复现；不得删除失败、离群值、不支持项或 FlashAttention 安装失败。
- 不为让候选通过而调整容差、shape、输入或断言；校准按设计方案 §5.1 留证据。
- 不把 timeline / profiling 数字混入 timing；本阶段不提前实现阶段 3 诊断链路。
- 不接入来源不明或未固定 commit 的公开实现；不下载私有实现、不上传任何私有源码；云端支出仍为 0，确需云端先逐次申请。
- 不在 `/end` 前打 tag，不开始阶段 2；完整可视化、检索更新与扩展组件不在本阶段范围。

## 4. DoD（可勾选，含真实运行证据要求）

- [ ] 环境真实返回、精确版本锁与未获得原因已登记；目标机确认为 RTX 5060 8GB，或环境不符已按冲突停下。
- [ ] 三核心与全部辅助契约可验证；canonical hash、字段失败、幂等、append-only、血缘和可见性测试全绿。
- [ ] SDPA 参考与 Triton 候选通过完整适用门禁矩阵；FlashAttention 已真实接入，或有非空安装 / 兼容失败证据并显式 skipped。
- [ ] 至少 1 个真实计时会话完成：5 轮、每实现每轮 25 warmup + 100 样本、顺序轮换与原始记录齐全；输出 run_id / 路径 / record_hash / 样本数。
- [ ] 故意失败 / 中断测试证明记录保留且不进延迟排名；ViewMetric 可从记录确定性重建，稳定性不足状态正确。
- [ ] FastAPI 与 React 页面读取同一真实记录；API 返回、页面血缘、环境水印、失败点和离散度有非空证据，无硬编码演示值。
- [ ] §2 所列目标命令原样执行成功；`python -m pytest tests/ -q`、前端测试与构建全绿，覆盖率如实采集或写「未采集 + 原因」。
- [ ] 跨阶段链路断言逐项标记：接入 → 门禁 → 计时 → 记录 → 视图 → API / UI；全链路为真实运行，不只单测。
- [ ] README / CONTRIBUTING / CODEBUDDY / 状态 / 数据源手册与实际一致；无作者声称值入结论、无性能估算冒充实测。
- [ ] 八段验收报告归档；未打执行期 tag，未开始阶段 2。

## 5. 冲突处理

本卡与文档 / 代码冲突 → 停下 + 引双方原文上报，不得自行取舍。高优先级文档没说、低优先级有规定 → 按低优先级执行并在报告注明来源。

## 6. Agent 有异议可直接提

本声明不因版本迭代删除。异议单列提出，不必先停下；不得把异议自行消化成「不用改」。

## 7. 输出

按验收报告八段在会话输出并归档到 `docs/记录/验收报告/`；会话与文件同文。输出后**停下**，等负责人 `/end`；不执行 `/clear` `/init` `/start`，不开始阶段 2。
