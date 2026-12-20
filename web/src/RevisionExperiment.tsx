import { useEffect, useMemo, useRef, useState } from "react";

import { errorMessage, fetchPrivateJson, postPrivateJson } from "./api";
import { shortHash } from "./format";
import type {
  Evaluation,
  HumanLabel,
  Recipe,
  Revision,
  SourcePreview,
} from "./types";

const RECIPE_SHAPES: Record<string, { shapes: string[]; defaultShape: string }> = {
  activation: {
    shapes: ["act_1d_odd", "act_2d_odd", "act_3d_odd", "act_4d_base", "act_4d_large"],
    defaultShape: "act_1d_odd",
  },
  gemm: {
    shapes: ["gemm_min", "gemm_odd", "gemm_base", "gemm_large", "gemm_max"],
    defaultShape: "gemm_base",
  },
  attention: {
    shapes: ["mha_min", "mha_odd", "gqa_basic", "mha_causal", "mha_base"],
    defaultShape: "mha_base",
  },
};

const LABEL_OPTIONS = [
  { value: "positive_optimization", label: "正优化" },
  { value: "negative_optimization", label: "负优化" },
  { value: "no_optimization", label: "无优化" },
  { value: "abandoned", label: "放弃" },
  { value: "pending", label: "待定" },
];

const PREVIEW_STATUS_LABELS: Record<string, string> = {
  succeeded: "预览成功",
  failed: "预览失败",
  timeout: "预览超时",
  not_available: "预览不可用",
};

function defaultRecipe(component: string): Recipe {
  const def = RECIPE_SHAPES[component] ?? RECIPE_SHAPES.activation;
  return {
    component,
    shape_id: def.defaultShape,
    dtype: "fp32",
    seed: 0,
    distribution: "normal",
  };
}

export default function RevisionExperiment({
  component,
  implId,
  sourcePath,
  content,
  editable,
  dirty,
}: {
  component: string;
  implId: string | null;
  sourcePath: string | null;
  content: string;
  editable: boolean;
  dirty: boolean;
}) {
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [revisionsError, setRevisionsError] = useState<string | null>(null);
  const [selectedRevisionId, setSelectedRevisionId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Revision | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [confirmingSave, setConfirmingSave] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedFingerprint, setSavedFingerprint] = useState<string | null>(null);
  const [recipe, setRecipe] = useState<Recipe>(() => defaultRecipe(component));
  const [previews, setPreviews] = useState<SourcePreview[]>([]);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [evaluationsError, setEvaluationsError] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evaluationError, setEvaluationError] = useState<string | null>(null);
  const [approver, setApprover] = useState("");
  const [labelEvaluationId, setLabelEvaluationId] = useState<string | null>(null);
  const [labelValue, setLabelValue] = useState("positive_optimization");
  const [labeler, setLabeler] = useState("");
  const [labelReason, setLabelReason] = useState("");
  const [labeling, setLabeling] = useState(false);
  const [labelError, setLabelError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<
    "revision" | "preview" | "evaluation" | "label"
  >("revision");
  const drawerRef = useRef<HTMLDivElement>(null);
  const [actionStartedAt, setActionStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    setRecipe(defaultRecipe(component));
    setSelectedRevisionId(null);
    setDetail(null);
    setConfirmingSave(false);
    setSaveMessage(null);
    setSaveError(null);
    setSavedFingerprint(null);
    setPreviews([]);
    setEvaluations([]);
    setPreviewError(null);
    setEvaluationError(null);
    setLabelError(null);
    setLabelEvaluationId(null);
    setExpanded(false);
    setActiveTab("revision");
    setActionStartedAt(null);
    setElapsed(0);
  }, [component, implId, sourcePath]);

  useEffect(() => {
    if (!expanded) return;
    const frame = window.requestAnimationFrame(() => {
      const node = drawerRef.current;
      if (node && typeof node.scrollIntoView === "function") {
        node.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [expanded, activeTab]);

  useEffect(() => {
    if (!actionStartedAt) {
      setElapsed(0);
      return;
    }
    const tick = () =>
      setElapsed(Math.max(0, Math.floor((Date.now() - actionStartedAt) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [actionStartedAt]);

  useEffect(() => {
    let active = true;
    setRevisionsError(null);
    fetchPrivateJson<{ revisions: Revision[] }>(
      `/revisions?component=${encodeURIComponent(component)}`,
    )
      .then((payload) => {
        if (!active) return;
        const items = Array.isArray(payload?.revisions) ? payload.revisions : [];
        setRevisions(items);
        setSelectedRevisionId((current) => {
          if (current && items.some((item) => item.revision_id === current)) {
            return current;
          }
          const matching = items.filter((item) => item.impl_id === implId);
          return matching.length ? matching[matching.length - 1].revision_id : null;
        });
      })
      .catch((reason) => {
        if (!active) return;
        setRevisions([]);
        setRevisionsError(errorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [component, implId, reload]);

  useEffect(() => {
    if (!selectedRevisionId) {
      setDetail(null);
      return;
    }
    let active = true;
    setDetailError(null);
    fetchPrivateJson<Revision>(`/revisions/${selectedRevisionId}`)
      .then((payload) => {
        if (active) setDetail(payload);
      })
      .catch((reason) => {
        if (active) setDetailError(errorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [selectedRevisionId, reload]);

  useEffect(() => {
    if (!selectedRevisionId) {
      setPreviews([]);
      setEvaluations([]);
      return;
    }
    let active = true;
    setEvaluationsError(null);
    Promise.all([
      fetchPrivateJson<{ previews: SourcePreview[] }>(
        `/previews?revision_id=${encodeURIComponent(selectedRevisionId)}`,
      ),
      fetchPrivateJson<{ evaluations: Evaluation[] }>(
        `/evaluations?revision_id=${encodeURIComponent(selectedRevisionId)}`,
      ),
    ])
      .then(([previewPayload, evaluationPayload]) => {
        if (!active) return;
        const fetchedPreviews = Array.isArray(previewPayload?.previews)
          ? previewPayload.previews
          : [];
        const fetchedEvaluations = Array.isArray(evaluationPayload?.evaluations)
          ? evaluationPayload.evaluations
          : [];
        setPreviews((current) => {
          const merged = new Map<string, SourcePreview>();
          for (const item of fetchedPreviews) merged.set(item.preview_id, item);
          for (const item of current) {
            if (item.revision_id === selectedRevisionId && !merged.has(item.preview_id)) {
              merged.set(item.preview_id, item);
            }
          }
          return Array.from(merged.values());
        });
        setEvaluations((current) => {
          const merged = new Map<string, Evaluation>();
          for (const item of fetchedEvaluations) merged.set(item.evaluation_id, item);
          for (const item of current) {
            if (item.revision_id === selectedRevisionId && !merged.has(item.evaluation_id)) {
              merged.set(item.evaluation_id, item);
            }
          }
          return Array.from(merged.values());
        });
      })
      .catch((reason) => {
        if (!active) return;
        setPreviews([]);
        setEvaluations([]);
        setEvaluationsError(errorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [selectedRevisionId, reload]);

  const selectedRevision = useMemo(
    () => revisions.find((item) => item.revision_id === selectedRevisionId) ?? null,
    [revisions, selectedRevisionId],
  );
  const latestPreview = previews.length ? previews[previews.length - 1] : null;
  const latestEvaluation = evaluations.length
    ? evaluations[evaluations.length - 1]
    : null;
  const labelsForEvaluation = useMemo(() => {
    if (!labelEvaluationId) return [] as HumanLabel[];
    const evaluation = evaluations.find(
      (item) => item.evaluation_id === labelEvaluationId,
    );
    return evaluation?.labels ?? (evaluation?.latest_label ? [evaluation.latest_label] : []);
  }, [evaluations, labelEvaluationId]);

  const saveRevision = async () => {
    if (!implId || !sourcePath) return;
    setSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    try {
      const payload = await postPrivateJson<{ created: boolean; revision: Revision }>(
        "/revisions",
        {
          impl_id: implId,
          files: { [sourcePath]: content },
          created_by: "local-user",
          source: "browser_draft",
        },
      );
      setSelectedRevisionId(payload.revision.revision_id);
      setConfirmingSave(false);
      setSavedFingerprint(`${implId}|${sourcePath}|${content}`);
      setSaveMessage(
        payload.created
          ? `已保存不可变修订 ${shortHash(payload.revision.revision_id)}（内容寻址）`
          : `内容与已有修订一致，幂等复用 ${shortHash(payload.revision.revision_id)}`,
      );
      setReload((value) => value + 1);
      setActiveTab("revision");
    } catch (reason) {
      setSaveError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const runPreview = async () => {
    if (!selectedRevisionId) return;
    setPreviewing(true);
    setPreviewError(null);
    setActionStartedAt(Date.now());
    try {
      const result = await postPrivateJson<SourcePreview>(
        `/revisions/${selectedRevisionId}/preview`,
        {
          recipe,
          requested_by: "local-user",
          timeout_seconds: 180,
        },
      );
      setPreviews((current) =>
        current.some((item) => item.preview_id === result.preview_id)
          ? current
          : [...current, result],
      );
    } catch (reason) {
      setPreviewError(errorMessage(reason));
    } finally {
      setPreviewing(false);
      setActionStartedAt(null);
    }
  };

  const runEvaluation = async () => {
    if (!selectedRevisionId || !approver.trim()) return;
    setEvaluating(true);
    setEvaluationError(null);
    setActionStartedAt(Date.now());
    try {
      const result = await postPrivateJson<Evaluation>(
        `/revisions/${selectedRevisionId}/evaluations`,
        {
          recipe,
          approved_by: approver.trim(),
          requested_by: "local-user",
        },
      );
      setEvaluations((current) =>
        current.some((item) => item.evaluation_id === result.evaluation_id)
          ? current
          : [...current, result],
      );
      if (result.status === "succeeded") {
        setLabelEvaluationId(result.evaluation_id);
      }
    } catch (reason) {
      setEvaluationError(errorMessage(reason));
    } finally {
      setEvaluating(false);
      setActionStartedAt(null);
    }
  };

  const submitLabel = async () => {
    if (!labelEvaluationId) return;
    setLabeling(true);
    setLabelError(null);
    try {
      await postPrivateJson<{ created: boolean; label: HumanLabel }>(
        `/evaluations/${labelEvaluationId}/labels`,
        {
          label: labelValue,
          labeler: labeler.trim(),
          reason: labelReason.trim(),
        },
      );
      const updated = await fetchPrivateJson<{ evaluations: Evaluation[] }>(
        `/evaluations?revision_id=${encodeURIComponent(selectedRevisionId ?? "")}`,
      );
      setEvaluations(Array.isArray(updated?.evaluations) ? updated.evaluations : []);
      setLabelReason("");
    } catch (reason) {
      setLabelError(errorMessage(reason));
    } finally {
      setLabeling(false);
    }
  };

  if (!implId || !sourcePath) return null;

  const shapeConfig = RECIPE_SHAPES[component] ?? RECIPE_SHAPES.activation;
  const previewStatusLabel = latestPreview
    ? PREVIEW_STATUS_LABELS[latestPreview.status] ?? latestPreview.status
    : null;

  const fingerprint = `${implId}|${sourcePath}|${content}`;
  const draftSaved = savedFingerprint === fingerprint;
  const draftLabel = !dirty
    ? "草稿与基线一致"
    : draftSaved
      ? "草稿已保存为修订"
      : "草稿未保存为修订";
  const revisionCount = revisions.filter((item) => item.impl_id === implId).length;
  const labelTarget =
    evaluations.find(
      (item) => item.evaluation_id === labelEvaluationId && item.status === "succeeded",
    ) ?? evaluations.find((item) => item.status === "succeeded") ?? null;
  const summaryParts = [
    draftLabel,
    revisionCount ? `${revisionCount} 个修订` : null,
    latestPreview ? `预览 ${previewStatusLabel}` : null,
    latestEvaluation
      ? `评测 ${latestEvaluation.status} · ${
          latestEvaluation.label_display || "待标注"
        }`
      : null,
  ].filter((part): part is string => Boolean(part));

  return (
    <section
      className="revision-experiment"
      data-testid="revision-experiment"
      aria-label="源码实验闭环"
    >
      <button
        type="button"
        className="experiment-summary"
        data-testid="experiment-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="experiment-summary-dot" aria-hidden="true" />
        <span className="experiment-summary-text">{summaryParts.join(" · ")}</span>
        <span className="experiment-summary-action">
          {expanded ? "收起" : "实验工具"}
        </span>
      </button>

      {expanded ? (
        <div className="experiment-drawer" data-testid="experiment-drawer" ref={drawerRef}>
          <div className="experiment-tabs" role="tablist" aria-label="源码实验步骤">
            {(
              [
                ["revision", "修订"],
                ["preview", "预览"],
                ["evaluation", "评测"],
                ["label", "标注"],
              ] as const
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                role="tab"
                className="experiment-tab"
                data-testid={`experiment-tab-${tab}`}
                aria-selected={activeTab === tab}
                onClick={() => setActiveTab(tab)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="experiment-pane" data-testid={`experiment-pane-${activeTab}`}>
            {activeTab === "revision" ? (
              <>
                <div className="revision-subhead">
                  <span>草稿 → 不可变修订</span>
                  <span
                    className={`meta-pill ${draftSaved ? "accent" : "warn"}`}
                    data-testid="draft-unsaved-badge"
                  >
                    {draftLabel}
                  </span>
                </div>
                {editable ? (
                  <div className="revision-save-row">
                    <button
                      type="button"
                      className="primary-button compact-button"
                      data-testid="save-revision-button"
                      disabled={saving}
                      onClick={() => {
                        setConfirmingSave(true);
                        setSaveError(null);
                        setSaveMessage(null);
                      }}
                    >
                      保存为修订…
                    </button>
                    {confirmingSave ? (
                      <div className="revision-confirm" role="dialog" aria-label="确认保存修订">
                        <span className="note" data-testid="save-revision-confirm-text">
                          确认保存当前草稿为不可变修订？不会修改仓库源码。
                        </span>
                        <button
                          type="button"
                          className="primary-button compact-button"
                          data-testid="confirm-save-revision"
                          disabled={saving}
                          onClick={() => void saveRevision()}
                        >
                          {saving ? "保存中…" : "确认保存"}
                        </button>
                        <button
                          type="button"
                          className="ghost-button compact-button"
                          data-testid="cancel-save-revision"
                          disabled={saving}
                          onClick={() => setConfirmingSave(false)}
                        >
                          取消
                        </button>
                      </div>
                    ) : null}
                    {saveMessage ? (
                      <span className="note" role="status" data-testid="save-revision-status">
                        {saveMessage}
                      </span>
                    ) : null}
                    {saveError ? (
                      <span className="note error" role="alert" data-testid="save-revision-error">
                        保存失败：{saveError}
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <p className="note" data-testid="revision-readonly-note">
                    当前实现只读，仅本地 CUDA 源码可保存为修订。
                  </p>
                )}
                <div className="revision-list" data-testid="revision-list">
                  {revisionsError ? (
                    <p className="note error" role="alert" data-testid="revisions-error">
                      读取修订失败：{revisionsError}
                    </p>
                  ) : revisionCount === 0 ? (
                    <p className="note" data-testid="revisions-empty">
                      暂无已保存修订
                    </p>
                  ) : (
                    <ul className="revision-items">
                      {revisions
                        .filter((item) => item.impl_id === implId)
                        .map((item) => (
                          <li key={item.revision_id}>
                            <button
                              type="button"
                              className={`revision-item${item.revision_id === selectedRevisionId ? " selected" : ""}`}
                              data-testid={`revision-item-${shortHash(item.revision_id)}`}
                              aria-pressed={item.revision_id === selectedRevisionId}
                              onClick={() => setSelectedRevisionId(item.revision_id)}
                            >
                              <span className="mono">{shortHash(item.revision_id)}</span>
                              <span>{item.created_by}</span>
                              <span>{item.visibility}</span>
                              <span>{item.change_count} 处变更</span>
                            </button>
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
                {selectedRevision ? (
                  <div className="revision-detail" data-testid="revision-detail">
                    <div className="revision-meta-grid">
                      <span className="meta-pill">
                        内容 <span className="mono">{shortHash(selectedRevision.content_hash)}</span>
                      </span>
                      <span className="meta-pill">不可变</span>
                      <span className="meta-pill">{selectedRevision.visibility}</span>
                      {selectedRevision.parent_revision_id ? (
                        <span className="meta-pill">
                          父修订 <span className="mono">{shortHash(selectedRevision.parent_revision_id)}</span>
                        </span>
                      ) : null}
                    </div>
                    {detailError ? (
                      <p className="note error" role="alert">
                        读取差异失败：{detailError}
                      </p>
                    ) : null}
                    {detail && detail.revision_id === selectedRevision.revision_id ? (
                      <div className="revision-diff" data-testid="revision-diff">
                        {(detail.diff ?? detail.changes ?? []).map((change) => (
                          <div key={change.path} className="revision-diff-item">
                            <div className="revision-diff-head">
                              <span className="mono">{change.path}</span>
                              <span className="meta-pill">{change.change}</span>
                            </div>
                            {change.unified_diff ? (
                              <pre className="revision-diff-text">{change.unified_diff}</pre>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : null}

            {activeTab === "preview" ? (
              <>
                <div className="revision-subhead">
                  <span>调试预览（非正式沙盒）</span>
                  <span className="meta-pill warn" data-testid="preview-nonformal-note">
                    不写入正式记录/图表/导出
                  </span>
                </div>
                {previewing ? (
                  <div className="experiment-progress" role="status" aria-live="polite" data-testid="preview-progress">
                    <span className="experiment-spinner" aria-hidden="true" />
                    <span>
                      预览已提交：复制修订快照 → 隔离沙盒受控编译 → 门禁 → 固定协议计时。首次编译通常需
                      30–90 秒，已等待 {elapsed} 秒；请勿关闭页面或重复提交。
                    </span>
                  </div>
                ) : null}
                <div className="revision-recipe experiment-form-row" data-testid="preview-recipe">
                  <label className="control-field">
                    <span>shape</span>
                    <select
                      data-testid="revision-shape-select"
                      value={recipe.shape_id}
                      onChange={(event) => setRecipe({ ...recipe, shape_id: event.target.value })}
                    >
                      {shapeConfig.shapes.map((shape) => (
                        <option key={shape} value={shape}>
                          {shape}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="control-field">
                    <span>dtype</span>
                    <select
                      data-testid="revision-dtype-select"
                      value={recipe.dtype}
                      onChange={(event) => setRecipe({ ...recipe, dtype: event.target.value })}
                    >
                      <option value="fp32">fp32</option>
                      <option value="fp16">fp16</option>
                      <option value="bf16">bf16</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    className="ghost-button compact-button"
                    data-testid="revision-preview-button"
                    disabled={previewing || !selectedRevisionId}
                    onClick={() => void runPreview()}
                  >
                    {previewing ? "预览中…" : "调试预览"}
                  </button>
                </div>
                {previewError ? (
                  <p className="note error" role="alert" data-testid="revision-preview-error">
                    预览请求失败：{previewError}
                  </p>
                ) : null}
                {!previewing && latestPreview ? (
                  <div
                    className="revision-result preview-result"
                    data-testid="revision-preview-result"
                    data-preview-status={latestPreview.status}
                  >
                    <div className="revision-result-row">
                      <span
                        className={`meta-pill ${latestPreview.status === "succeeded" ? "accent" : "warn"}`}
                        data-testid="revision-preview-status"
                      >
                        {previewStatusLabel}
                      </span>
                      <span className="meta-pill">formal=false</span>
                      <span className="meta-pill">not_recorded=true</span>
                    </div>
                    {latestPreview.reason ? (
                      <p className="note" data-testid="revision-preview-reason">
                        {latestPreview.reason}
                      </p>
                    ) : null}
                    {latestPreview.metrics ? (
                      <p className="note" data-testid="revision-preview-metrics">
                        中位 {latestPreview.metrics.median_ms} ms · p95 {latestPreview.metrics.p95_ms} ms ·{" "}
                        {latestPreview.metrics.sample_count} 样本 / {latestPreview.metrics.round_count} 轮（非正式）
                      </p>
                    ) : null}
                    {latestPreview.log_excerpt ? (
                      <pre className="revision-log" data-testid="revision-preview-log">
                        {latestPreview.log_excerpt}
                      </pre>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : null}

            {activeTab === "evaluation" ? (
              <>
                <div className="revision-subhead">
                  <span>正式评测</span>
                  <span className="note">需人工确认人；不自动批准候选、不跳过门禁</span>
                </div>
                {evaluating ? (
                  <div className="experiment-progress" role="status" aria-live="polite" data-testid="evaluation-progress">
                    <span className="experiment-spinner" aria-hidden="true" />
                    <span>
                      正式评测已提交：人工确认 → 受控构建 → 正确性门禁 → 固定协议计时 → append-only
                      RunRecord。首次编译通常需 30–90 秒，已等待 {elapsed} 秒；请勿关闭页面或重复提交。
                    </span>
                  </div>
                ) : null}
                <div className="revision-eval-controls experiment-form-row">
                  <label className="control-field">
                    <span>确认人（必填）</span>
                    <input
                      type="text"
                      data-testid="evaluation-approver"
                      value={approver}
                      placeholder="例如：负责人"
                      onChange={(event) => setApprover(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="primary-button compact-button"
                    data-testid="revision-evaluate-button"
                    disabled={evaluating || !approver.trim() || !selectedRevisionId}
                    onClick={() => void runEvaluation()}
                  >
                    {evaluating ? "评测中…" : "正式评测"}
                  </button>
                </div>
                {evaluationError ? (
                  <p className="note error" role="alert" data-testid="revision-evaluation-error">
                    正式评测请求失败：{evaluationError}
                  </p>
                ) : null}
                {evaluationsError ? (
                  <p className="note error" role="alert">
                    读取评测失败：{evaluationsError}
                  </p>
                ) : null}
                {!evaluating && evaluations.length === 0 ? (
                  <p className="note" data-testid="evaluations-empty">
                    暂无正式评测记录
                  </p>
                ) : evaluating ? null : (
                  <div className="evaluation-list" data-testid="evaluation-list">
                    {evaluations.map((item) => (
                      <div
                        key={item.evaluation_id}
                        className="revision-result evaluation-item"
                        data-testid="evaluation-result"
                        data-evaluation-status={item.status}
                      >
                        <div className="revision-result-row">
                          <span
                            className={`meta-pill ${item.status === "succeeded" ? "accent" : "warn"}`}
                            data-testid="evaluation-status"
                          >
                            {item.status}
                          </span>
                          <span className="meta-pill">确认人 {item.approved_by}</span>
                          <span className="meta-pill" data-testid="evaluation-gate">
                            门禁 {item.gate_status ?? "未通过/未执行"}
                          </span>
                        </div>
                        {item.reason ? (
                          <p className="note" data-testid="evaluation-reason">
                            {item.reason}
                          </p>
                        ) : null}
                        {item.metrics ? (
                          <p className="note" data-testid="evaluation-metrics">
                            中位 {item.metrics.median_ms} ms · p95 {item.metrics.p95_ms} ms ·{" "}
                            {item.metrics.sample_count} 样本 / {item.metrics.round_count} 轮 · run{" "}
                            <span className="mono">{item.run_id ? shortHash(item.run_id) : "—"}</span>
                          </p>
                        ) : null}
                        <div className="evaluation-label-row">
                          <span className="meta-pill" data-testid="evaluation-label-display">
                            {item.label_display || "待标注"}
                          </span>
                          {item.status === "succeeded" ? (
                            <button
                              type="button"
                              className="ghost-button compact-button"
                              data-testid="open-label-form"
                              onClick={() => {
                                setLabelEvaluationId(item.evaluation_id);
                                setLabelError(null);
                                setActiveTab("label");
                              }}
                            >
                              人工标注
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : null}

            {activeTab === "label" ? (
              labelTarget ? (
                <div className="label-form experiment-form-row" data-testid="label-form">
                  <div className="revision-subhead">
                    <span>人工标注</span>
                    <span className="meta-pill" data-testid="evaluation-label-display">
                      {labelTarget.label_display || "待标注"}
                    </span>
                  </div>
                  <label className="control-field">
                    <span>标注</span>
                    <select
                      data-testid="evaluation-label-select"
                      value={labelValue}
                      onChange={(event) => setLabelValue(event.target.value)}
                    >
                      {LABEL_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="control-field">
                    <span>标注人</span>
                    <input
                      type="text"
                      data-testid="label-labeler"
                      value={labeler}
                      placeholder="例如：负责人"
                      onChange={(event) => setLabeler(event.target.value)}
                    />
                  </label>
                  <label className="control-field">
                    <span>理由/备注</span>
                    <input
                      type="text"
                      data-testid="label-reason"
                      value={labelReason}
                      placeholder="必填"
                      onChange={(event) => setLabelReason(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="primary-button compact-button"
                    data-testid="label-submit"
                    disabled={labeling || !labeler.trim() || !labelReason.trim()}
                    onClick={() => void submitLabel()}
                  >
                    {labeling ? "保存中…" : "保存人工标注"}
                  </button>
                  {labelError ? (
                    <span className="note error" role="alert" data-testid="label-error">
                      {labelError}
                    </span>
                  ) : null}
                  {labelsForEvaluation.length ? (
                    <ul className="label-history" data-testid="label-history">
                      {labelsForEvaluation.map((label) => (
                        <li key={label.label_id}>
                          {label.label_display} · {label.labeler} · {label.reason}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : (
                <p className="note" data-testid="label-empty">
                  暂无可标注的成功评测；未标注时显示「待标注」。
                </p>
              )
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
