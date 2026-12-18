import { useState } from "react";

import { CHART_TYPE_LABELS } from "../constants";
import { formatWindow } from "../format";
import { guideFor, RULE_GUIDES } from "../guidance";
import type { RuleGuide } from "../guidance";
import { shortHash } from "../format";
import type { Diagnosis, Run } from "../types";

function ChartAnchorLinks({
  guide,
  ruleId,
  testId,
}: {
  guide: RuleGuide;
  ruleId: string;
  testId: string;
}) {
  return (
    <span className="chart-links" data-testid={testId}>
      {guide.retestCharts.map((chartType) => (
        <a
          key={chartType}
          href={`#chart-${chartType}`}
          className="chip-link"
          data-testid={`retest-link-${ruleId}-${chartType}`}
        >
          {CHART_TYPE_LABELS[chartType] ?? chartType}
        </a>
      ))}
    </span>
  );
}

export default function DiagnosisPanel({
  diagnoses,
  visibleDiagnoses,
  visibleDiagnosticRuns,
  selectedRunId,
  matchedRuleCount,
  loading,
  error,
  onRetry,
  onClearFilter,
}: {
  diagnoses: Diagnosis[];
  visibleDiagnoses: Diagnosis[];
  visibleDiagnosticRuns: Run[];
  selectedRunId: string | null;
  matchedRuleCount: number;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onClearFilter: () => void;
}) {
  const [openRule, setOpenRule] = useState<string | null>(null);
  const matchedRuleIds = new Set(
    diagnoses.flatMap((diagnosis) =>
      diagnosis.rule_hits
        .filter((hit) => hit.status === "matched")
        .map((hit) => hit.rule_id),
    ),
  );
  const guideEntries = Object.entries(RULE_GUIDES).sort(([left], [right]) => {
    const leftMatched = matchedRuleIds.has(left) ? 0 : 1;
    const rightMatched = matchedRuleIds.has(right) ? 0 : 1;
    return leftMatched - rightMatched;
  });

  return (
    <section id="diagnosis" className="panel diagnosis" data-testid="diagnosis-panel" aria-busy={loading}>
      <div className="section-head">
        <div>
          <h2>诊断归因与规则引导</h2>
          <p className="note">
            timeline / profiling 诊断运行与 timing 运行分列；剖析数字只在本区展示，不进入验收对比图。
          </p>
        </div>
        <span className="section-chip">{matchedRuleCount} 条命中</span>
      </div>
      <div
        id="rule-guide-panel"
        className="rule-guide-panel"
        data-testid="rule-guide-panel"
      >
        <h3>瓶颈规则指引（默认收起，单开手风琴）</h3>
        <p className="note">
          命中规则时优先展示对应指引；展开一条不会拉高其余卡片造成空白。
        </p>
        <div className="guide-list">
          {guideEntries.map(([ruleId, guide]) => (
            <details
              key={ruleId}
              className="guide-detail"
              data-testid={`rule-doc-${ruleId}`}
              open={openRule === ruleId}
              onToggle={(event) => {
                const isOpen = event.currentTarget.open;
                setOpenRule((previous) =>
                  isOpen ? ruleId : previous === ruleId ? null : previous,
                );
              }}
            >
              <summary>
                <span>
                  {guide.label}
                  {matchedRuleIds.has(ruleId) ? (
                    <span className="tag matched-tag">命中</span>
                  ) : null}
                </span>
                <code>{ruleId}</code>
              </summary>
              <p className="sub">{guide.rule}</p>
              <p>{guide.what}</p>
              <p className="sub">建议观察：{guide.counters.join(" · ")}</p>
              <p className="sub">下一步：{guide.next}</p>
              <p className="sub">
                复测：{guide.retest}{" "}
                <ChartAnchorLinks
                  guide={guide}
                  ruleId={ruleId}
                  testId={`retest-links-doc-${ruleId}`}
                />
              </p>
            </details>
          ))}
        </div>
      </div>
      {error ? (
        <div className="banner error" role="alert" data-testid="diagnosis-error">
          读取诊断失败：{error}{" "}
          <button type="button" className="link-button" data-testid="retry-diagnosis" onClick={onRetry}>
            重试
          </button>
        </div>
      ) : loading ? (
        <p
          className="loading-state"
          role="status"
          aria-live="polite"
          aria-busy="true"
          data-testid="diagnosis-loading"
        >
          正在读取诊断记录…
        </p>
      ) : null}
      {!error && !loading && selectedRunId ? (
        <p className="note filter-box" data-testid="diagnosis-filter">
          筛选 run {shortHash(selectedRunId)}
          <button
            type="button"
            className="link-button"
            data-testid="diagnosis-clear"
            onClick={onClearFilter}
          >
            清除筛选
          </button>
        </p>
      ) : null}
      {!error && !loading && visibleDiagnoses.length === 0 ? (
        <p className="empty" data-testid="diagnosis-not-run">
          诊断归因：not_run；先执行 warp-gauge diagnose 记录诊断运行。
        </p>
      ) : null}
      {!error && !loading && visibleDiagnoses.length > 0 ? (
        <div className="diagnosis-list">
          {visibleDiagnoses.map((diagnosis) => (
            <article
              key={diagnosis.diag_id}
              className={`diagnosis-entry ${diagnosis.status}`}
              data-testid="diagnosis-entry"
              data-visibility={diagnosis.visibility}
            >
              <div className="entry-head">
                <h3>
                  {diagnosis.adapter_version} · {diagnosis.tool}
                </h3>
                <span className={`tag ${diagnosis.status === "available" ? "good" : "bad"}`}>
                  {diagnosis.status}
                </span>
              </div>
              <p className="note">
                {diagnosis.run_class} · {diagnosis.run_status} ·{" "}
                {diagnosis.visibility} · {diagnosis.started_at}
              </p>
              <p
                className={diagnosis.status === "available" ? "good" : "bad"}
                data-testid="diagnosis-status"
              >
                {diagnosis.status}
                {diagnosis.reason ? ` · ${diagnosis.reason}` : ""}
              </p>
              <p className="attribution" data-testid="diagnosis-attribution">
                {diagnosis.attribution.summary}
              </p>
              <p className="sub">
                窗口：{formatWindow(diagnosis.window_filter)} · 工具版本：
                {diagnosis.version}
              </p>
              <p className="sub" data-testid="diagnosis-metrics">
                指标：
                {Object.entries(diagnosis.metrics)
                  .filter(
                    ([, value]) =>
                      value !== null &&
                      typeof value !== "boolean" &&
                      typeof value !== "object",
                  )
                  .slice(0, 6)
                  .map(([key, value]) => `${key}=${String(value)}`)
                  .join(" · ") || "—"}
              </p>
              <ul className="rule-hits">
                {diagnosis.rule_hits.map((hit) => {
                  const guide = guideFor(hit.rule_id);
                  return (
                    <li
                      key={`${diagnosis.diag_id}-${hit.rule_id}`}
                      className={`rule-hit ${hit.status}`}
                      data-testid="rule-hit"
                    >
                      <strong>
                        {hit.rule_id}@{hit.rule_version}
                      </strong>{" "}
                      <span>{hit.status}</span>
                      <div>{hit.message}</div>
                      <div className="sub">
                        证据：{hit.evidence_refs.join(", ") || "—"}
                      </div>
                      {hit.status === "matched" ? (
                        <div
                          className="rule-guidance"
                          data-testid={`rule-guidance-${hit.rule_id}`}
                        >
                          <p>
                            <strong>{guide.label}</strong> · {guide.what}
                          </p>
                          <p className="sub">
                            建议观察：{guide.counters.join(" · ")}
                          </p>
                          <p className="sub">下一步：{guide.next}</p>
                          <p className="sub">
                            复测：{guide.retest}{" "}
                            <ChartAnchorLinks
                              guide={guide}
                              ruleId={hit.rule_id}
                              testId={`retest-links-hit-${hit.rule_id}`}
                            />
                          </p>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </article>
          ))}
        </div>
      ) : null}
      {!error && !loading && visibleDiagnosticRuns.length > 0 ? (
        <div data-testid="diagnostic-runs">
          <h3>诊断运行（{visibleDiagnosticRuns.length} 条）</h3>
          <div className="table-wrap">
            <table>
              <caption>诊断运行记录（timeline / profiling）</caption>
              <thead>
                <tr>
                  <th scope="col">run_id</th>
                  <th scope="col">工具</th>
                  <th scope="col">类别</th>
                  <th scope="col">状态</th>
                  <th scope="col">错误 / 原因</th>
                </tr>
              </thead>
              <tbody>
                {visibleDiagnosticRuns.map((run) => (
                  <tr
                    key={run.run_id}
                    data-testid={`diagnostic-run-${run.run_id}`}
                    data-visibility={run.visibility ?? "public"}
                    className={run.status === "succeeded" ? undefined : "failed"}
                  >
                    <td className="mono">{shortHash(run.run_id)}</td>
                    <td>{run.tool ?? "—"}</td>
                    <td>{run.run_class}</td>
                    <td className={run.status === "succeeded" ? "good" : "bad"}>
                      {run.status}
                    </td>
                    <td>{run.error_summary?.message ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
  );
}
