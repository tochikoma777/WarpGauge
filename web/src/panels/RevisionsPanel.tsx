import { useEffect, useState } from "react";

import { errorMessage, fetchPrivateJson } from "../api";
import { componentLabel } from "../constants";
import { shortHash } from "../format";
import type { Evaluation, Revision } from "../types";

export default function RevisionsPanel() {
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchPrivateJson<{ revisions: Revision[] }>("/revisions"),
      fetchPrivateJson<{ evaluations: Evaluation[] }>("/evaluations"),
    ])
      .then(([revisionPayload, evaluationPayload]) => {
        if (!active) return;
        setRevisions(Array.isArray(revisionPayload?.revisions) ? revisionPayload.revisions : []);
        setEvaluations(
          Array.isArray(evaluationPayload?.evaluations)
            ? evaluationPayload.evaluations
            : [],
        );
        setLoaded(true);
      })
      .catch((reason) => {
        if (!active) return;
        setRevisions([]);
        setEvaluations([]);
        setError(errorMessage(reason));
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!loaded || (revisions.length === 0 && evaluations.length === 0 && !error)) {
    return null;
  }

  return (
    <section
      id="revisions"
      className="panel revisions-panel"
      data-testid="revisions-panel"
      aria-label="源码修订与正式评测"
    >
      <div className="section-head">
        <h2>源码修订与评测</h2>
        <span className="section-chip">
          {revisions.length} 个修订 · {evaluations.length} 次正式评测
        </span>
      </div>
      {error ? (
        <p className="note error" role="alert">
          读取修订/评测失败：{error}
        </p>
      ) : null}
      {revisions.length > 0 ? (
        <div className="revisions-panel-list" data-testid="revisions-panel-list">
          {revisions.map((revision) => {
            const related = evaluations.filter(
              (item) => item.revision_id === revision.revision_id,
            );
            return (
              <article key={revision.revision_id} className="revision-card">
                <div className="revision-result-row">
                  <span className="meta-pill">
                    修订 <span className="mono">{shortHash(revision.revision_id)}</span>
                  </span>
                  <span className="meta-pill">{componentLabel(revision.component ?? "")}</span>
                  <span className="meta-pill">{revision.visibility}</span>
                  <span className="meta-pill">{revision.created_by}</span>
                  <span className="meta-pill">{revision.change_count} 处变更</span>
                </div>
                <p className="note">
                  {revision.name ?? revision.impl_id} · content_hash{" "}
                  <span className="mono">{shortHash(revision.content_hash)}</span> ·{" "}
                  {revision.created_at}
                </p>
                {related.length === 0 ? (
                  <p className="note" data-testid="revision-panel-no-eval">
                    暂无正式评测（未标注显示「待标注」，预览不进入正式记录）
                  </p>
                ) : (
                  <div className="revision-panel-evals">
                    {related.map((item) => (
                      <div
                        key={item.evaluation_id}
                        className="revision-panel-eval"
                        data-testid="revision-panel-eval"
                      >
                        <div className="revision-result-row">
                          <span
                            className={`meta-pill ${item.status === "succeeded" ? "accent" : "warn"}`}
                          >
                            {item.status}
                          </span>
                          <span className="meta-pill">门禁 {item.gate_status ?? "未通过/未执行"}</span>
                          <span className="meta-pill">确认人 {item.approved_by}</span>
                          <span className="meta-pill">标注 {item.label_display || "待标注"}</span>
                          {item.run_id ? (
                            <span className="meta-pill">
                              run <span className="mono">{shortHash(item.run_id)}</span>
                            </span>
                          ) : null}
                        </div>
                        {item.metrics ? (
                          <p className="note">
                            中位 {item.metrics.median_ms} ms · p95 {item.metrics.p95_ms} ms ·{" "}
                            {item.metrics.sample_count} 样本 / {item.metrics.round_count} 轮
                          </p>
                        ) : null}
                        {item.reason ? <p className="note">{item.reason}</p> : null}
                      </div>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
