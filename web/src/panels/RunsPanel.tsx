import { Fragment, useState } from "react";

import { componentLabel } from "../constants";
import { formatCi, formatMs, manifestSummary, shortHash } from "../format";
import type { Diagnosis, ImplementationManifest, Run, ViewMetric } from "../types";

export default function RunsPanel({
  timingRuns,
  viewByImpl,
  component,
  viewsLoading,
  viewsError,
  onRetryViews,
  onFocusRunDiagnosis,
  onFocusRunLineage,
  diagnoses = [],
  manifests,
}: {
  timingRuns: Run[];
  viewByImpl: Map<string, ViewMetric>;
  component: string;
  viewsLoading: boolean;
  viewsError: string | null;
  onRetryViews: () => void;
  onFocusRunDiagnosis: (runId: string) => void;
  onFocusRunLineage?: (runId: string) => void;
  diagnoses?: Diagnosis[];
  manifests?: Map<string, ImplementationManifest>;
}) {
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  if (timingRuns.length === 0) return null;
  const diagnosedRunIds = new Set<string>();
  for (const diagnosis of diagnoses) {
    diagnosedRunIds.add(diagnosis.run_id);
    if (diagnosis.parent_run_id) diagnosedRunIds.add(diagnosis.parent_run_id);
  }
  return (
    <section id="runs" className="panel" aria-busy={viewsLoading}>
      <div className="section-head">
        <div>
          <h2>运行记录（{timingRuns.length} 条）</h2>
          <p className="note">
            同一组内的中位延迟、IQR 与 95% CI 由 RunRecord 派生；失败记录保留在表格中；点击「详情」展开运行元数据。
          </p>
        </div>
        <span className="section-chip">{componentLabel(component)}</span>
      </div>
      {viewsError ? (
        <div className="banner error" role="alert" data-testid="views-error">
          读取视图指标失败：{viewsError}{" "}
          <button type="button" className="link-button" data-testid="retry-views" onClick={onRetryViews}>
            重试
          </button>
        </div>
      ) : null}
      {viewsLoading ? (
        <p
          className="loading-state"
          role="status"
          aria-live="polite"
          aria-busy="true"
          data-testid="views-loading"
        >
          正在读取视图指标…
        </p>
      ) : null}
      <div className="table-wrap">
        <table>
          <caption>当前组件 timing 运行记录（含失败记录）</caption>
          <thead>
            <tr>
              <th scope="col">实现</th>
              <th scope="col">状态</th>
              <th scope="col">中位延迟</th>
              <th scope="col">IQR</th>
              <th scope="col">95% CI</th>
              <th scope="col">轮数 / 样本</th>
              <th scope="col">record_hash</th>
              <th scope="col">详情</th>
              <th scope="col">诊断</th>
            </tr>
          </thead>
          <tbody>
            {timingRuns.map((run) => {
              const view = viewByImpl.get(
                `${run.component ?? "attention"}:${run.impl_id}`,
              );
              const failed = run.status !== "succeeded";
              const expanded = expandedRunId === run.run_id;
              const hasDiagnosis = diagnosedRunIds.has(run.run_id);
              const manifest = manifests?.get(run.impl_id);
              const summary = manifestSummary(manifest, run.impl_id);
              return (
                <Fragment key={run.run_id}>
                  <tr
                    className={failed ? "failed" : undefined}
                    data-visibility={run.visibility ?? "public"}
                  >
                    <td>
                      <strong>{run.adapter_version}</strong>
                      <div className="sub">{shortHash(run.impl_id)}</div>
                    </td>
                    <td className={failed ? "bad" : "good"}>{run.status}</td>
                    <td>{formatMs(view?.value)}</td>
                    <td>{view?.dispersion ? view.dispersion.iqr.toFixed(4) : "—"}</td>
                    <td>{formatCi(view?.confidence_interval)}</td>
                    <td>{view ? `${view.round_count} / ${view.sample_count}` : "—"}</td>
                    <td className="mono">{shortHash(run.record_hash)}</td>
                    <td>
                      <button
                        type="button"
                        className="link-button"
                        data-testid={`run-detail-toggle-${run.run_id}`}
                        aria-expanded={expanded}
                        onClick={() =>
                          setExpandedRunId(expanded ? null : run.run_id)
                        }
                      >
                        {expanded ? "收起" : "详情"}
                      </button>
                    </td>
                    <td>
                      {hasDiagnosis ? (
                        <button
                          type="button"
                          className="link-button"
                          data-testid={`run-diagnosis-${run.run_id}`}
                          onClick={() => onFocusRunDiagnosis(run.run_id)}
                        >
                          查看诊断
                        </button>
                      ) : (
                        <span
                          className="sub"
                          data-testid={`run-no-diagnosis-${run.run_id}`}
                        >
                          暂无诊断记录
                        </span>
                      )}
                    </td>
                  </tr>
                  {expanded ? (
                    <tr
                      key={`detail-${run.run_id}`}
                      className="run-detail-row"
                      data-testid={`run-detail-${run.run_id}`}
                      data-visibility={run.visibility ?? "public"}
                    >
                      <td colSpan={9}>
                        <dl className="build-meta">
                          <div>
                            <dt>run_id</dt>
                            <dd className="mono">{run.run_id}</dd>
                          </div>
                          <div>
                            <dt>record_hash</dt>
                            <dd className="mono">{run.record_hash}</dd>
                          </div>
                          <div>
                            <dt>manifest 名称</dt>
                            <dd>{summary.name}</dd>
                          </div>
                          <div>
                            <dt>dtype / shape</dt>
                            <dd>
                              {run.dtype ?? "—"} / {run.shape_id ?? "—"}
                            </dd>
                          </div>
                          <div>
                            <dt>可见性</dt>
                            <dd>{run.visibility}</dd>
                          </div>
                          <div>
                            <dt>来源 commit / 构建</dt>
                            <dd className="mono">
                              {run.source_commit ?? "—"} ·{" "}
                              {run.build_artifact_id ?? "—"}
                            </dd>
                          </div>
                          <div>
                            <dt>环境 / 代码版本</dt>
                            <dd className="mono">
                              {run.env_fingerprint_id ?? "—"} · {run.code_version ?? "—"}
                            </dd>
                          </div>
                          <div>
                            <dt>跳转</dt>
                            <dd>
                              <a
                                href="#chart-lineage"
                                className="chip-link"
                                data-testid={`run-lineage-${run.run_id}`}
                                onClick={(event) => {
                                  if (onFocusRunLineage) {
                                    event.preventDefault();
                                    onFocusRunLineage(run.run_id);
                                  }
                                }}
                              >
                                查看血缘
                              </a>{" "}
                              {hasDiagnosis ? (
                                <button
                                  type="button"
                                  className="link-button"
                                  data-testid={`run-detail-diagnosis-${run.run_id}`}
                                  onClick={() => onFocusRunDiagnosis(run.run_id)}
                                >
                                  查看诊断
                                </button>
                              ) : (
                                <span className="sub">暂无诊断记录</span>
                              )}
                            </dd>
                          </div>
                        </dl>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
