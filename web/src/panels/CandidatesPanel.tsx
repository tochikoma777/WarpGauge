import { useState } from "react";

import { fetchPrivateJson, errorMessage } from "../api";
import { copyText } from "../clipboard";
import { shortHash } from "../format";
import type { BuildArtifact, BuildLog, Candidate } from "../types";

type BuildLogView = {
  open: boolean;
  loading: boolean;
  data: BuildLog | null;
  error: string | null;
};

function localCudaMetadata(build: BuildArtifact): Record<string, unknown> | null {
  const local = build.extensions?.local_cuda;
  if (!local || typeof local !== "object") return null;
  return local as Record<string, unknown>;
}

function buildSourceSummary(build: BuildArtifact): string | null {
  const metadata = localCudaMetadata(build);
  if (!metadata) return null;
  const toolchain =
    metadata.toolchain && typeof metadata.toolchain === "object"
      ? (metadata.toolchain as Record<string, unknown>)
      : null;
  const pieces = [
    `本地 CUDA ${String(metadata.mode ?? "—")}`,
    `绑定 ${String(metadata.binding_mode ?? "—")}`,
    `入口 ${String(metadata.entry_function ?? "—")}`,
    `可复现性 ${String(metadata.reproducibility ?? "—")}`,
  ];
  if (metadata.module_name) pieces.push(`module ${String(metadata.module_name)}`);
  if (toolchain?.version) pieces.push(`nvcc ${String(toolchain.version)}`);
  if (metadata.source_tree_hash) {
    pieces.push(`source ${shortHash(String(metadata.source_tree_hash))}`);
  }
  return pieces.join(" · ");
}

function downloadTextFile(
  content: string,
  filename: string,
  type = "text/plain;charset=utf-8",
): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function CopyButton({
  text,
  label,
  testId,
  onCopy,
}: {
  text: string;
  label: string;
  testId: string;
  onCopy: (text: string, label: string) => void;
}) {
  return (
    <button
      type="button"
      className="copy-button"
      data-testid={testId}
      aria-label={`复制${label}`}
      title={`复制${label}`}
      onClick={() => onCopy(text, label)}
    >
      复制
    </button>
  );
}

export default function CandidatesPanel({
  candidates,
  builds,
  buildsByCandidate,
  loading,
  candidatesError,
  buildsError,
  onRetryCandidates,
  onRetryBuilds,
}: {
  candidates: Candidate[];
  builds: BuildArtifact[];
  buildsByCandidate: Map<string, BuildArtifact[]>;
  loading: boolean;
  candidatesError: string | null;
  buildsError: string | null;
  onRetryCandidates: () => void;
  onRetryBuilds: () => void;
}) {
  const [buildLogs, setBuildLogs] = useState<Record<string, BuildLogView>>({});
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [gateFilter, setGateFilter] = useState<string>("all");
  const [visibilityFilter, setVisibilityFilter] = useState<string>("all");
  const filteredCandidates = candidates.filter(
    (candidate) =>
      (gateFilter === "all" || candidate.gate_status === gateFilter) &&
      (visibilityFilter === "all" || candidate.visibility === visibilityFilter),
  );
  const activeCandidate =
    filteredCandidates.find((candidate) => candidate.candidate_id === selectedId) ??
    filteredCandidates[0] ??
    null;

  const copy = async (text: string, label: string) => {
    const ok = await copyText(text);
    setCopyStatus(ok ? `已复制${label}` : `复制${label}失败：剪贴板不可用`);
  };

  const loadBuildLog = async (buildId: string) => {
    setBuildLogs((previous) => ({
      ...previous,
      [buildId]: { open: true, loading: true, data: null, error: null },
    }));
    try {
      const payload = await fetchPrivateJson<BuildLog>(
        `/builds/${encodeURIComponent(buildId)}/log`,
      );
      setBuildLogs((previous) => ({
        ...previous,
        [buildId]: { open: true, loading: false, data: payload, error: null },
      }));
    } catch (reason) {
      setBuildLogs((previous) => ({
        ...previous,
        [buildId]: {
          open: true,
          loading: false,
          data: null,
          error: errorMessage(reason),
        },
      }));
    }
  };

  const toggleBuildLog = (buildId: string) => {
    const current = buildLogs[buildId];
    if (current?.open) {
      setBuildLogs((previous) => ({
        ...previous,
        [buildId]: { ...current, open: false },
      }));
      return;
    }
    void loadBuildLog(buildId);
  };

  const downloadBuildLog = (log: BuildLog) => {
    if (!log.content) return;
    downloadTextFile(
      log.content,
      `build-${log.build_artifact_id.slice(0, 12)}.log`,
    );
  };

  return (
    <section id="candidates" className="panel candidates" data-testid="candidate-panel" aria-busy={loading}>
      <div className="section-head">
        <div>
          <h2>候选与构建</h2>
          <p className="note">
            候选必须经人工闸门 approved 才能构建；作者声称值只作元数据并标「未复现」，不进入结论。默认展示摘要，详情可展开。
          </p>
        </div>
        <span className="section-chip">
          {loading ? "加载中…" : `${candidates.length} 候选 · ${builds.length} 构建`}
        </span>
      </div>
      <p className="copy-status" role="status" aria-live="polite" data-testid="copy-status">
        {copyStatus ?? ""}
      </p>
      {buildsError ? (
        <div className="banner error" role="alert" data-testid="builds-error">
          读取构建记录失败：{buildsError}{" "}
          <button type="button" className="link-button" data-testid="retry-builds" onClick={onRetryBuilds}>
            重试
          </button>
        </div>
      ) : null}
      {candidatesError ? (
        <div className="banner error" role="alert" data-testid="candidates-error">
          读取候选记录失败：{candidatesError}{" "}
          <button type="button" className="link-button" data-testid="retry-candidates" onClick={onRetryCandidates}>
            重试
          </button>
        </div>
      ) : loading ? (
        <p
          className="loading-state"
          role="status"
          aria-live="polite"
          aria-busy="true"
          data-testid="candidates-loading"
        >
          正在读取候选与构建记录…
        </p>
      ) : candidates.length === 0 ? (
        <p className="empty" data-testid="candidates-empty">
          候选与构建：not_run；先执行 warp-gauge candidate submit --file &lt;candidate.json&gt; --data tmp/runs。
        </p>
      ) : (
        <div className="candidate-toolbar" data-testid="candidate-toolbar">
          <label className="component-picker">
            <span className="picker-label">闸门</span>
            <select
              data-testid="candidate-gate-filter"
              value={gateFilter}
              onChange={(event) => setGateFilter(event.target.value)}
            >
              <option value="all">全部</option>
              <option value="approved">approved</option>
              <option value="pending">pending</option>
              <option value="rejected">rejected</option>
            </select>
          </label>
          <label className="component-picker">
            <span className="picker-label">可见性</span>
            <select
              data-testid="candidate-visibility-filter"
              value={visibilityFilter}
              onChange={(event) => setVisibilityFilter(event.target.value)}
            >
              <option value="all">全部</option>
              <option value="public">public</option>
              <option value="private">private</option>
              <option value="closed">closed</option>
            </select>
          </label>
          <span className="note" data-testid="candidate-filter-count">
            显示 {filteredCandidates.length} / {candidates.length} 个候选（全局）
          </span>
        </div>
      )}
      {!loading && !candidatesError && candidates.length > 0 && filteredCandidates.length === 0 ? (
        <p className="empty" data-testid="candidates-filtered-empty">
          当前筛选条件下没有候选；调整闸门或可见性筛选。
        </p>
      ) : null}
      {!loading && !candidatesError && filteredCandidates.length > 0 && activeCandidate ? (
        <div className="candidate-master-detail" data-testid="candidate-master-detail">
          <ul className="candidate-list" aria-label="候选列表">
            {filteredCandidates.map((candidate) => {
              const active = candidate.candidate_id === activeCandidate.candidate_id;
              return (
                <li key={candidate.candidate_id}>
                  <button
                    type="button"
                    className={`candidate-list-item${active ? " selected" : ""}`}
                    data-testid={`candidate-item-${candidate.candidate_id}`}
                    data-visibility={candidate.visibility}
                    aria-pressed={active}
                    onClick={() => setSelectedId(candidate.candidate_id)}
                  >
                    <span>
                      <strong>{candidate.source_type}</strong> · {shortHash(candidate.candidate_id)}
                    </span>
                    <span className="sub">
                      {candidate.gate_status} · {candidate.visibility} · {candidate.hardware} ·{" "}
                      {candidate.dtype}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="candidate-detail">
            {(() => {
              const candidate = activeCandidate;
              const candidateBuilds = buildsByCandidate.get(candidate.candidate_id) ?? [];
              const claimsCount = candidate.claimed_metrics.length;
              return (
                <article
                  key={candidate.candidate_id}
                  className="diagnosis-entry candidate-card"
                  data-testid="candidate-entry"
                  data-visibility={candidate.visibility}
                >
                  <div className="entry-head">
                    <h3>
                      {candidate.source_type} · {shortHash(candidate.candidate_id)}
                    </h3>
                    <span className={`tag visibility-${candidate.visibility}`}>
                      {candidate.visibility}
                    </span>
                    <p
                      className={
                        candidate.gate_status === "approved"
                          ? "good inline-status"
                          : candidate.gate_status === "rejected"
                            ? "bad inline-status"
                            : "note inline-status"
                      }
                      data-testid="candidate-gate-status"
                    >
                      闸门：{candidate.gate_status}
                      {candidate.gate_reason ? ` · ${candidate.gate_reason}` : ""}
                    </p>
                  </div>
                  <section className="candidate-overview">
                    <p className="candidate-summary">
                      {candidate.license} · commit {shortHash(candidate.fixed_commit)} ·{" "}
                      {candidate.hardware} · {candidate.dtype} · 声称值 {claimsCount} 条（unreproduced）
                    </p>
                    <div className="claimed-metrics" data-testid="candidate-claims">
                      <span className="sub">作者声称值（未复现，不进入结论）：</span>
                      {claimsCount === 0 ? (
                        <span className="muted-inline">无</span>
                      ) : (
                        <ul>
                          {candidate.claimed_metrics.map((metric, index) => (
                            <li key={index}>
                              {String(metric.name ?? "claim")} ={" "}
                              {String(metric.value ?? "—")}{" "}
                              <span className="claim-badge">unreproduced</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <details
                      className="entry-details"
                      data-testid={`candidate-details-${candidate.candidate_id}`}
                    >
                      <summary>查看候选详情（来源 / 元数据 / 复制）</summary>
                      <p className="note">{candidate.source_url}</p>
                      <dl className="build-meta" data-testid="candidate-meta">
                        <div>
                          <dt>许可证 / commit</dt>
                          <dd>
                            {candidate.license} · {shortHash(candidate.fixed_commit)}{" "}
                            <CopyButton
                              text={candidate.fixed_commit}
                              label="完整 commit"
                              testId={`copy-commit-${candidate.candidate_id}`}
                              onCopy={copy}
                            />
                          </dd>
                        </div>
                        <div>
                          <dt>硬件 / dtype</dt>
                          <dd>
                            {candidate.hardware} · {candidate.dtype}
                          </dd>
                        </div>
                        <div>
                          <dt>可见性</dt>
                          <dd>{candidate.visibility}</dd>
                        </div>
                        <div>
                          <dt>检索时间</dt>
                          <dd>{candidate.retrieved_at}</dd>
                        </div>
                        {candidate.gate_decided_by ? (
                          <div>
                            <dt>决定人</dt>
                            <dd>{candidate.gate_decided_by}</dd>
                          </div>
                        ) : null}
                        <div>
                          <dt>候选 ID</dt>
                          <dd className="mono" title={candidate.candidate_id}>
                            {shortHash(candidate.candidate_id)}{" "}
                            <CopyButton
                              text={candidate.candidate_id}
                              label="候选 ID"
                              testId={`copy-candidate-${candidate.candidate_id}`}
                              onCopy={copy}
                            />
                          </dd>
                        </div>
                      </dl>
                    </details>
                  </section>
                  <section className="candidate-builds-section">
                    <h4>构建（{candidateBuilds.length}）</h4>
                    {candidateBuilds.length === 0 ? (
                      <p className="empty" data-testid="candidate-build-not-run">
                        构建：not_run；先执行 warp-gauge build --candidate-id &lt;id&gt; --data tmp/runs。
                      </p>
                    ) : (
                      <ul className="rule-hits">
                        {candidateBuilds.map((build) => {
                          const metadata = localCudaMetadata(build);
                          const toolchain =
                            metadata?.toolchain && typeof metadata.toolchain === "object"
                              ? (metadata.toolchain as Record<string, unknown>)
                              : null;
                          const logState = buildLogs[build.build_artifact_id];
                          const logData = logState?.data;
                          return (
                            <li
                              key={build.build_artifact_id}
                              className={`rule-hit build-entry ${build.status}`}
                              data-testid="build-entry"
                              data-visibility={build.visibility}
                            >
                              <div className="build-head">
                                <strong>构建 {build.status}</strong>
                                <span className="tag">{build.build_mode}</span>
                                <span className={`tag visibility-${build.visibility}`}>
                                  {build.visibility}
                                </span>
                                {build.artifact_hash ? (
                                  <span className="mono" title={build.artifact_hash}>
                                    产物 {shortHash(build.artifact_hash)}
                                  </span>
                                ) : null}
                                <span className="build-reason">
                                  {build.reason ?? (build.artifact_hash ? "artifact recorded" : "—")}
                                </span>
                              </div>
                              <div className="build-log-actions">
                                <button
                                  type="button"
                                  className="link-button"
                                  data-testid={`build-log-toggle-${build.build_artifact_id}`}
                                  aria-expanded={logState?.open ?? false}
                                  onClick={() => toggleBuildLog(build.build_artifact_id)}
                                >
                                  {logState?.open ? "隐藏构建日志" : "查看构建日志"}
                                </button>
                                {logData?.available ? (
                                  <button
                                    type="button"
                                    className="link-button"
                                    data-testid={`build-log-download-${build.build_artifact_id}`}
                                    onClick={() => downloadBuildLog(logData)}
                                  >
                                    下载 build.log
                                  </button>
                                ) : null}
                                {logData?.content ? (
                                  <CopyButton
                                    text={logData.content}
                                    label="构建日志"
                                    testId={`build-log-copy-${build.build_artifact_id}`}
                                    onCopy={copy}
                                  />
                                ) : null}
                              </div>
                              {logState?.open ? (
                                <div
                                  className="build-log-panel"
                                  data-testid="build-log-panel"
                                  aria-busy={logState.loading}
                                >
                                  {logState.loading ? (
                                    <p
                                      className="loading-state"
                                      role="status"
                                      aria-live="polite"
                                      aria-busy="true"
                                      data-testid="build-log-loading"
                                    >
                                      正在读取 build.log…
                                    </p>
                                  ) : null}
                                  {logState.error ? (
                                    <p className="bad" role="alert" data-testid="build-log-error">
                                      读取失败：{logState.error}{" "}
                                      <button
                                        type="button"
                                        className="link-button"
                                        data-testid={`build-log-retry-${build.build_artifact_id}`}
                                        onClick={() => loadBuildLog(build.build_artifact_id)}
                                      >
                                        重试
                                      </button>
                                    </p>
                                  ) : null}
                                  {logData ? (
                                    logData.available ? (
                                      <>
                                        <pre className="build-log" data-testid="build-log">
                                          {logData.content}
                                        </pre>
                                        {logData.truncated ? (
                                          <p className="note">
                                            日志已截断（仅显示前 200,000 字符）。
                                          </p>
                                        ) : null}
                                      </>
                                    ) : (
                                      <p
                                        className="empty"
                                        data-testid="build-log-unavailable"
                                      >
                                        {logData.reason ?? "build.log not recorded"}
                                      </p>
                                    )
                                  ) : null}
                                </div>
                              ) : null}
                              <details
                                className="entry-details"
                                data-testid={`build-details-${build.build_artifact_id}`}
                              >
                                <summary>查看构建详情（ID / digest / commit / 元数据 / 复制）</summary>
                                <dl className="build-meta">
                                  <div>
                                    <dt>构建 ID</dt>
                                    <dd className="mono" title={build.build_artifact_id}>
                                      {shortHash(build.build_artifact_id)}{" "}
                                      <CopyButton
                                        text={build.build_artifact_id}
                                        label="构建 ID"
                                        testId={`copy-build-${build.build_artifact_id}`}
                                        onCopy={copy}
                                      />
                                    </dd>
                                  </div>
                                  <div>
                                    <dt>builder digest</dt>
                                    <dd className="mono" title={build.builder_digest}>
                                      {shortHash(build.builder_digest)}{" "}
                                      <CopyButton
                                        text={build.builder_digest}
                                        label="builder digest"
                                        testId={`copy-digest-${build.build_artifact_id}`}
                                        onCopy={copy}
                                      />
                                    </dd>
                                  </div>
                                  <div>
                                    <dt>source commit</dt>
                                    <dd className="mono">
                                      {build.source_commit
                                        ? shortHash(build.source_commit)
                                        : "—"}
                                      {build.source_commit ? (
                                        <CopyButton
                                          text={build.source_commit}
                                          label="source commit"
                                          testId={`copy-source-commit-${build.build_artifact_id}`}
                                          onCopy={copy}
                                        />
                                      ) : null}
                                    </dd>
                                  </div>
                                  <div>
                                    <dt>闸门</dt>
                                    <dd>{build.candidate_gate_status}</dd>
                                  </div>
                                  <div>
                                    <dt>创建时间</dt>
                                    <dd>{build.created_at}</dd>
                                  </div>
                                  {build.artifact_hash ? (
                                    <div>
                                      <dt>artifact_hash</dt>
                                      <dd className="mono" title={build.artifact_hash}>
                                        {shortHash(build.artifact_hash)}{" "}
                                        <CopyButton
                                          text={build.artifact_hash}
                                          label="artifact hash"
                                          testId={`copy-artifact-${build.build_artifact_id}`}
                                          onCopy={copy}
                                        />
                                      </dd>
                                    </div>
                                  ) : null}
                                </dl>
                                {build.extensions?.entry_path ? (
                                  <div data-testid="build-source" className="sub">
                                    {String(build.extensions.source_url ?? "")} ·{" "}
                                    {String(build.extensions.entry_path)} ·{" "}
                                    {String(build.extensions.entry_function ?? "")}
                                  </div>
                                ) : null}
                                {metadata ? (
                                  <div
                                    className="build-local-cuda"
                                    data-testid="build-local-cuda"
                                  >
                                    <div>{buildSourceSummary(build)}</div>
                                    <dl className="build-meta">
                                      <div>
                                        <dt>mode / 绑定</dt>
                                        <dd>
                                          {String(metadata.mode ?? "—")} /{" "}
                                          {String(metadata.binding_mode ?? "—")}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt>入口 / 模块</dt>
                                        <dd>
                                          {String(metadata.entry_function ?? "—")} /{" "}
                                          {String(metadata.module_name ?? "—")}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt>可复现性</dt>
                                        <dd>{String(metadata.reproducibility ?? "—")}</dd>
                                      </div>
                                      <div>
                                        <dt>工具链</dt>
                                        <dd>
                                          {toolchain?.version
                                            ? `nvcc ${String(toolchain.version)}`
                                            : "—"}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt>源码树 hash</dt>
                                        <dd className="mono">
                                          {metadata.source_tree_hash
                                            ? shortHash(String(metadata.source_tree_hash))
                                            : "—"}
                                        </dd>
                                      </div>
                                    </dl>
                                  </div>
                                ) : null}
                              </details>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                </article>
              );
            })()}
          </div>
        </div>
      ) : null}
    </section>
  );
}
