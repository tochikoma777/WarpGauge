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
  const isSelected = (diagnosis: Diagnosis) =>
    Boolean(
      selectedRunId &&
        (diagnosis.run_id === selectedRunId ||
          diagnosis.parent_run_id === selectedRunId),
    );
  const availableCount = diagnoses.filter((diagnosis) => diagnosis.status === "available").length;
  const unavailableCount = diagnoses.length - availableCount;
  const unavailableDiagnoses = diagnoses.filter((diagnosis) => diagnosis.status !== "available");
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
      <div className="diagnosis-summary" data-testid="diagnosis-summary">
        <p>
          可用诊断 {availableCount} 条 · 不可用 {unavailableCount} 条 · 规则命中{" "}
          {matchedRuleCount} 次（去重规则：{Array.from(matchedRuleIds).join(", ") || "无"}）
        </p>
        {unavailableDiagnoses.length > 0 ? (
          <ul>
            {unavailableDiagnoses.slice(0, 3).map((diagnosis) => (
              <li key={diagnosis.diag_id} className="sub">
                {diagnosis.tool} · {diagnosis.reason ?? diagnosis.status}
              </li>
            ))}
          </ul>
        ) : null}
        {visibleDiagnoses.length > 0 ? (
          <p className="sub">
            归因摘要：
            {visibleDiagnoses
              .map((diagnosis) => diagnosis.attribution.summary)
              .filter(Boolean)
              .slice(0, 2)
              .join("；") || "—"}
          </p>
        ) : null}
      </div>
      <div
        id="rule-guide-panel"
        className="rule-guide-panel"
        data-testid="rule-guide-panel"
      >
        <h3>瓶颈规则指引</h3>
        <p className="note">
          命中规则时优先展示对应指引；原始指标、窗口与证据收进折叠详情。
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
            <details
              key={diagnosis.diag_id}
              className={`diagnosis-entry ${diagnosis.status}${isSelected(diagnosis) ? " selected" : ""}`}
              data-testid="diagnosis-entry"
              data-visibility={diagnosis.visibility}
              data-run-id={diagnosis.run_id}
              data-parent-run-id={diagnosis.parent_run_id ?? undefined}
              data-selected={isSelected(diagnosis) ? "true" : undefined}
              aria-current={isSelected(diagnosis) ? "true" : undefined}
              open={isSelected(diagnosis) ? true : undefined}
            >
              <summary className="diagnosis-entry-summary">
                <span className="diagnosis-entry-title">
                  {diagnosis.adapter_version} · {diagnosis.tool}
                </span>
                <span className={`tag ${diagnosis.status === "available" ? "good" : "bad"}`}>
                  {diagnosis.status}
                </span>
                <span className="sub">
                  {diagnosis.run_class} · {diagnosis.visibility} · {diagnosis.started_at}
                  {diagnosis.reason ? ` · ${diagnosis.reason}` : ""}
                  {diagnosis.rule_hits.filter((hit) => hit.status === "matched").length > 0
                    ? ` · 命中 ${diagnosis.rule_hits.filter((hit) => hit.status === "matched").length} 条规则`
                    : " · 无命中规则"}
                </span>
              </summary>
              <p className="attribution" data-testid="diagnosis-attribution">
                {diagnosis.attribution.summary}
              </p>
              <details className="entry-details diagnosis-raw" data-testid={`diagnosis-raw-${diagnosis.diag_id}`}>
                <summary>原始字段（metrics / 窗口 / 版本 / evidence）</summary>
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
              </details>
              {(() => {
                const matchedHits = diagnosis.rule_hits.filter(
                  (hit) => hit.status === "matched",
                );
                const otherHits = diagnosis.rule_hits.filter(
                  (hit) => hit.status !== "matched",
                );
                const renderHit = (hit: (typeof diagnosis.rule_hits)[number]) => {
                  const guide = guideFor(hit.rule_id);
                  return (
                    <li
                      key={`${diagnosis.diag_id}-${hit.rule_id}`}
                      className={`rule-hit ${hit.status}`}
                      data-testid="rule-hit"
                    >
                      <div className="rule-hit-line">
                        <strong>
                          {hit.rule_id}@{hit.rule_version}
                        </strong>{" "}
                        <span className={`hit-status ${hit.status}`}>{hit.status}</span>
                        <span className="rule-hit-message">{hit.message}</span>
                      </div>
                      {hit.status === "matched" ? (
                        <div
                          className="rule-guidance"
                          data-testid={`rule-guidance-${hit.rule_id}`}
                        >
                          <span>
                            <strong>{guide.label}</strong>
                          </span>{" "}
                          <a href={`#rule-doc-${hit.rule_id}`} className="chip-link">
                            查看规则指引与下一步
                          </a>{" "}
                          <ChartAnchorLinks
                            guide={guide}
                            ruleId={hit.rule_id}
                            testId={`retest-links-hit-${hit.rule_id}`}
                          />
                        </div>
                      ) : null}
                      <details className="hit-evidence">
                        <summary>证据引用</summary>
                        <div className="sub">
                          证据：{hit.evidence_refs.join(", ") || "—"}
                        </div>
                      </details>
                    </li>
                  );
                };
                return (
                  <>
                    {matchedHits.length > 0 ? (
                      <ul className="rule-hits" data-testid="matched-rule-hits">
                        {matchedHits.map(renderHit)}
                      </ul>
                    ) : null}
                    {otherHits.length > 0 ? (
                      <details
                        className="other-rule-hits"
                        data-testid={`other-rule-hits-${diagnosis.diag_id}`}
                      >
                        <summary>
                          其余 {otherHits.length} 条规则（未命中 / 未评估）
                        </summary>
                        <ul className="rule-hits">{otherHits.map(renderHit)}</ul>
                      </details>
                    ) : null}
                  </>
                );
              })()}
            </details>
          ))}
        </div>
      ) : null}
      {!error && !loading && visibleDiagnosticRuns.length > 0 ? (
        <div data-testid="diagnostic-runs">
          <details className="diagnostic-runs-details">
            <summary>诊断运行（{visibleDiagnosticRuns.length} 条，默认折叠）</summary>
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
                    className={[
                      run.status === "succeeded" ? "" : "failed",
                      selectedRunId === run.run_id ? "selected" : "",
                    ]
                      .filter(Boolean)
                      .join(" ") || undefined}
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
          </details>
        </div>
      ) : null}
    </section>
  );
}
