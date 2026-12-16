import { useEffect, useMemo, useRef, useState } from "react";

import CoverageMap from "./CoverageMap";
import { ChartRenderer } from "./charts";
import { formatCi, formatMs, formatWatermark, shortHash } from "./format";
import { guideFor, RULE_GUIDES } from "./guidance";
import { buildReportHtml, downloadHtml } from "./report";
import type {
  BuildArtifact,
  Candidate,
  ChartSpec,
  CoverageData,
  Diagnosis,
  Environment,
  Run,
  ViewMetric,
} from "./types";

const COMPONENT_LABELS: Record<string, string> = {
  attention: "Attention",
  gemm: "GEMM",
  activation: "Activation",
  norm: "Norm",
  rope: "RoPE",
  fused_gemm: "Fused GEMM",
  sampling: "Sampling",
  sampling_v2: "Sampling v2",
  kv_cache: "KV Cache",
  quantization: "Quantization",
  moe: "MoE",
  communication: "Communication",
  multi_gpu: "Multi-GPU",
};

const COMPONENT_ORDER = [
  "attention",
  "gemm",
  "activation",
  "norm",
  "rope",
  "fused_gemm",
  "sampling",
  "sampling_v2",
  "kv_cache",
  "quantization",
  "moe",
  "communication",
  "multi_gpu",
];

const includePrivate = "include_private=true";

type ThemeMode = "auto" | "light" | "dark";

const EMPTY_COVERAGE: CoverageData = {
  component_count: 0,
  covered_count: 0,
  impl_count: 0,
  components: [],
};

function componentLabel(component: string): string {
  return COMPONENT_LABELS[component] ?? component;
}

async function getJson<T>(path: string): Promise<T> {
  const separator = path.includes("?") ? "&" : "?";
  const response = await fetch(`${path}${separator}${includePrivate}`);
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

async function getPublicJson<T>(path: string, fallback: T): Promise<T> {
  try {
    const response = await fetch(path);
    if (!response.ok) return fallback;
    return (await response.json()) as T;
  } catch {
    return fallback;
  }
}

function formatWindow(filter: Record<string, unknown>): string {
  const parts = Object.entries(filter).map(
    ([key, value]) => `${key}=${String(value)}`,
  );
  return parts.length > 0 ? parts.join(" · ") : "—";
}

function buildSourceSummary(build: BuildArtifact): string | null {
  const local = build.extensions?.local_cuda;
  if (!local || typeof local !== "object") return null;
  const metadata = local as Record<string, unknown>;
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

export default function App() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [views, setViews] = useState<ViewMetric[]>([]);
  const [charts, setCharts] = useState<ChartSpec<unknown>[]>([]);
  const [diagnoses, setDiagnoses] = useState<Diagnosis[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [builds, setBuilds] = useState<BuildArtifact[]>([]);
  const [coverage, setCoverage] = useState<CoverageData | null>(null);
  const [environment, setEnvironment] = useState<Environment | null>(null);
  const [component, setComponent] = useState("attention");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reportStatus, setReportStatus] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem("wg-theme");
      return saved === "light" || saved === "dark" ? saved : "auto";
    } catch {
      return "auto";
    }
  });
  const manualSelection = useRef(false);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "auto") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("wg-theme", theme);
    } catch {
      // localStorage may be unavailable in private / test contexts
    }
  }, [theme]);

  useEffect(() => {
    let active = true;
    Promise.all([
      getJson<{ runs: Run[] }>("/runs"),
      getJson<{ views: ViewMetric[] }>("/views"),
      getJson<{ charts: ChartSpec<unknown>[] }>(
        `/charts?component=${component}`,
      ),
      getJson<{ diagnoses: Diagnosis[] }>("/diagnosis").catch(() => ({
        diagnoses: [],
      })),
      getJson<{ candidates: Candidate[] }>("/candidates").catch(() => ({
        candidates: [],
      })),
      getJson<{ builds: BuildArtifact[] }>("/builds").catch(() => ({
        builds: [],
      })),
      getJson<CoverageData>("/coverage").catch(() => EMPTY_COVERAGE),
      getJson<Environment>("/environment").catch(() => null),
    ])
      .then(
        ([
          runPayload,
          viewPayload,
          chartPayload,
          diagnosisPayload,
          candidatePayload,
          buildPayload,
          coveragePayload,
          env,
        ]) => {
          if (!active) return;
          setRuns(runPayload.runs ?? []);
          setViews(viewPayload.views ?? []);
          setCharts(chartPayload.charts ?? []);
          setDiagnoses(diagnosisPayload.diagnoses ?? []);
          setCandidates(candidatePayload.candidates ?? []);
          setBuilds(buildPayload.builds ?? []);
          setCoverage(coveragePayload ?? EMPTY_COVERAGE);
          setEnvironment(env);
          setError(null);
          if (
            !manualSelection.current &&
            (runPayload.runs ?? []).length > 0 &&
            !(runPayload.runs ?? []).some(
              (run) => (run.component ?? "attention") === component,
            )
          ) {
            setComponent(runPayload.runs[0].component ?? "attention");
          }
        },
      )
      .catch((reason: Error) => {
        if (active) setError(reason.message);
      });
    return () => {
      active = false;
    };
  }, [component]);

  const selectComponent = (next: string) => {
    manualSelection.current = true;
    setComponent(next);
  };

  const components = useMemo(() => {
    const covered = new Set<string>(coverage?.components.map((item) => item.component) ?? []);
    for (const run of runs) {
      covered.add(run.component ?? "attention");
    }
    covered.add(component);
    const order = new Map(COMPONENT_ORDER.map((item, index) => [item, index]));
    return [...covered].sort((left, right) => {
      const leftIndex = order.get(left) ?? Number.MAX_SAFE_INTEGER;
      const rightIndex = order.get(right) ?? Number.MAX_SAFE_INTEGER;
      return leftIndex !== rightIndex
        ? leftIndex - rightIndex
        : left.localeCompare(right);
    });
  }, [component, coverage, runs]);

  const timingRuns = useMemo(
    () =>
      runs.filter(
        (run) =>
          run.run_class === "timing" &&
          (run.component ?? "attention") === component,
      ),
    [component, runs],
  );

  const diagnosticRuns = useMemo(
    () => runs.filter((run) => run.run_class !== "timing"),
    [runs],
  );

  const visibleDiagnosticRuns = useMemo(() => {
    if (!selectedRunId) {
      return diagnosticRuns;
    }
    return diagnosticRuns.filter(
      (run) =>
        run.run_id === selectedRunId || run.parent_run_id === selectedRunId,
    );
  }, [diagnosticRuns, selectedRunId]);

  const viewByImpl = useMemo(() => {
    const mapping = new Map<string, ViewMetric>();
    for (const view of views) {
      const viewComponent = view.extensions.component ?? "attention";
      mapping.set(`${viewComponent}:${view.extensions.impl_id}`, view);
    }
    return mapping;
  }, [views]);

  const buildsByCandidate = useMemo(() => {
    const mapping = new Map<string, BuildArtifact[]>();
    for (const build of builds) {
      const items = mapping.get(build.candidate_id) ?? [];
      items.push(build);
      mapping.set(build.candidate_id, items);
    }
    return mapping;
  }, [builds]);

  const visibleDiagnoses = useMemo(() => {
    if (!selectedRunId) {
      return diagnoses;
    }
    return diagnoses.filter(
      (diagnosis) =>
        diagnosis.run_id === selectedRunId ||
        diagnosis.parent_run_id === selectedRunId,
    );
  }, [diagnoses, selectedRunId]);

  const hasData =
    runs.length > 0 ||
    charts.some((chart) => chart.source_record_hashes.length > 0);
  const watermark = charts[0]?.watermark;
  const failedRuns = runs.filter((run) => run.status !== "succeeded").length;
  const failedChartPoints = charts.reduce(
    (total, chart) => total + chart.failure_points.length,
    0,
  );
  const matchedRuleCount = diagnoses.reduce(
    (total, diagnosis) =>
      total +
      diagnosis.rule_hits.filter((hit) => hit.status === "matched").length,
    0,
  );
  const activeCoverage = coverage?.components.find(
    (item) => item.component === component,
  );

  const exportReport = async () => {
    setReportStatus("正在生成公开报告…");
    try {
      const [
        runPayload,
        viewPayload,
        chartPayload,
        diagPayload,
        candidatePayload,
        buildPayload,
        coveragePayload,
        envPayload,
      ] = await Promise.all([
        getPublicJson<{ runs: Run[] }>("/runs", { runs: [] }),
        getPublicJson<{ views: ViewMetric[] }>("/views", { views: [] }),
        getPublicJson<{ charts: ChartSpec<unknown>[] }>(
          `/charts?component=${component}`,
          { charts: [] },
        ),
        getPublicJson<{ diagnoses: Diagnosis[] }>("/diagnosis", {
          diagnoses: [],
        }),
        getPublicJson<{ candidates: Candidate[] }>("/candidates", {
          candidates: [],
        }),
        getPublicJson<{ builds: BuildArtifact[] }>("/builds", { builds: [] }),
        getPublicJson<CoverageData>("/coverage", EMPTY_COVERAGE),
        getPublicJson<Environment | null>("/environment", null),
      ]);
      void viewPayload;
      const html = buildReportHtml({
        component,
        runs: runPayload.runs ?? [],
        charts: chartPayload.charts ?? [],
        diagnoses: diagPayload.diagnoses ?? [],
        candidates: candidatePayload.candidates ?? [],
        builds: buildPayload.builds ?? [],
        coverage:
          coveragePayload && Array.isArray(coveragePayload.components)
            ? coveragePayload
            : null,
        environment: envPayload,
        generatedAt: new Date().toISOString(),
      });
      downloadHtml(html, `warp-gauge-${component}-public-report.html`);
      setReportStatus("公开报告已生成（private / closed 已过滤）");
    } catch (reason) {
      setReportStatus(
        `报告生成失败：${reason instanceof Error ? reason.message : String(reason)}`,
      );
    }
  };

  return (
    <main className="app-shell">
      <header className="hero">
        <div className="hero-top">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              WG
            </span>
            <div>
              <p className="eyebrow">A Trustworthy LLM Kernel Lab</p>
              <h1>WarpGauge · {componentLabel(component)} 可视化</h1>
              <p className="note">
                所有图表读取同一条 append-only RunRecord；失败点保留可见，不使用演示数据。
              </p>
            </div>
          </div>
          <div className="hero-actions">
            <label className="component-picker">
              组件
              <select
                data-testid="component-select"
                value={component}
                onChange={(event) => selectComponent(event.target.value)}
              >
                {components.map((item) => (
                  <option key={item} value={item}>
                    {componentLabel(item)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="primary-button"
              data-testid="export-report"
              onClick={exportReport}
            >
              导出公开报告（HTML）
            </button>
            <button
              type="button"
              className="ghost-button"
              data-testid="theme-toggle"
              onClick={() =>
                setTheme(theme === "auto" ? "light" : theme === "light" ? "dark" : "auto")
              }
              title="切换主题：自动 / 浅色 / 深色"
            >
              主题：{theme === "auto" ? "自动" : theme === "light" ? "浅色" : "深色"}
            </button>
          </div>
        </div>
        <div className="hero-meta">
          <p className="watermark" data-testid="app-watermark">
            {watermark
              ? formatWatermark(watermark)
              : environment?.gpu
                ? `${environment.gpu} · 本地私有模式`
                : "环境未记录 · 本地私有模式"}
          </p>
          {reportStatus ? (
            <span className="report-status" data-testid="report-status">
              {reportStatus}
            </span>
          ) : null}
        </div>
        <nav className="quick-nav" aria-label="页面导航">
          <a href="#coverage">组件覆盖</a>
          <a href="#charts">图表</a>
          <a href="#diagnosis">诊断与引导</a>
          <a href="#candidates">候选与构建</a>
          <a href="#runs">运行记录</a>
        </nav>
        <div className="stat-row" data-testid="summary-cards">
          <div className="stat-card">
            <span className="stat-label">组件覆盖</span>
            <strong>
              {coverage ? `${coverage.covered_count} / ${coverage.component_count}` : "—"}
            </strong>
            <span className="stat-hint">
              {activeCoverage?.covered ? "当前组件已覆盖" : "当前组件未运行"}
            </span>
          </div>
          <div className="stat-card">
            <span className="stat-label">当前组件运行</span>
            <strong>{timingRuns.length}</strong>
            <span className="stat-hint">timing 记录</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">失败保留</span>
            <strong>{failedRuns + failedChartPoints}</strong>
            <span className="stat-hint">运行 / 图表失败点</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">候选 / 构建</span>
            <strong>
              {candidates.length} / {builds.length}
            </strong>
            <span className="stat-hint">人工闸门驱动</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">诊断命中</span>
            <strong>{matchedRuleCount}</strong>
            <span className="stat-hint">{diagnoses.length} 条诊断报告</span>
          </div>
        </div>
        {watermark || environment ? (
          <p className="env-line">
            {environment?.gpu ?? "GPU 未记录"} · Python/Torch{" "}
            {environment?.pytorch ?? "—"} · Triton {environment?.triton ?? "—"} · SM{" "}
            {environment?.sm ?? "—"}
          </p>
        ) : null}
      </header>

      {error ? (
        <p className="error banner" data-testid="app-error">
          读取失败：{error}
        </p>
      ) : null}

      {!hasData && !error ? (
        <p className="empty banner" data-testid="app-empty">
          暂无运行记录：先执行 warp-gauge run。
        </p>
      ) : null}

      <div id="coverage">
        <CoverageMap
          coverage={coverage}
          selectedComponent={component}
          onSelect={selectComponent}
        />
      </div>

      {hasData ? (
        <section id="charts" className="panel charts-panel">
          <div className="section-head">
            <div>
              <h2>测量结果 · {componentLabel(component)}</h2>
              <p className="note">
                图表从 RunRecord / ViewMetric 派生，不落盘、不改写原始记录；失败点与未获得到位可见。
              </p>
            </div>
            <span className="section-chip">{charts.length} 张图</span>
          </div>
          <div className="charts" aria-label="图表">
            {charts.map((chart) => (
              <ChartRenderer
                key={chart.chart_id}
                chart={chart}
                onSelectRun={setSelectedRunId}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section id="candidates" className="panel candidates" data-testid="candidate-panel">
        <div className="section-head">
          <div>
            <h2>候选与构建</h2>
            <p className="note">
              候选必须经人工闸门 approved 才能构建；作者声称值只作元数据并标「未复现」，不进入结论。
            </p>
          </div>
          <span className="section-chip">
            {candidates.length} 候选 · {builds.length} 构建
          </span>
        </div>
        {candidates.length === 0 ? (
          <p className="empty" data-testid="candidates-empty">
            候选与构建：not_run；先执行 warp-gauge candidate submit。
          </p>
        ) : (
          <div className="diagnosis-list">
            {candidates.map((candidate) => {
              const candidateBuilds = buildsByCandidate.get(candidate.candidate_id) ?? [];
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
                  </div>
                  <p className="note">{candidate.source_url}</p>
                  <p className="sub">
                    许可证 {candidate.license} · commit {shortHash(candidate.fixed_commit)} ·{" "}
                    {candidate.hardware} · {candidate.dtype}
                    {candidate.gate_decided_by
                      ? ` · 决定人 ${candidate.gate_decided_by}`
                      : ""}
                  </p>
                  <p
                    className={
                      candidate.gate_status === "approved"
                        ? "good"
                        : candidate.gate_status === "rejected"
                          ? "bad"
                          : "note"
                    }
                    data-testid="candidate-gate-status"
                  >
                    闸门：{candidate.gate_status}
                    {candidate.gate_reason ? ` · ${candidate.gate_reason}` : ""}
                  </p>
                  <div className="claimed-metrics" data-testid="candidate-claims">
                    <span className="sub">作者声称值（未复现，不进入结论）：</span>
                    {candidate.claimed_metrics.length === 0 ? (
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
                  {candidateBuilds.length === 0 ? (
                    <p className="empty" data-testid="candidate-build-not-run">
                      构建：not_run
                    </p>
                  ) : (
                    <ul className="rule-hits">
                      {candidateBuilds.map((build) => (
                        <li
                          key={build.build_artifact_id}
                          className={`rule-hit ${build.status}`}
                          data-testid="build-entry"
                          data-visibility={build.visibility}
                        >
                          <div className="build-head">
                            <strong>构建 {build.status}</strong>
                            <span className="tag">{build.build_mode}</span>
                            {build.artifact_hash ? (
                              <span className="mono">
                                产物 {shortHash(build.artifact_hash)}
                              </span>
                            ) : null}
                          </div>
                          <div>
                            {build.reason ?? (build.artifact_hash ? "artifact recorded" : "—")}
                          </div>
                          {build.extensions?.entry_path ? (
                            <div data-testid="build-source" className="sub">
                              {String(build.extensions.source_url ?? "")} ·{" "}
                              {String(build.extensions.entry_path)} ·{" "}
                              {String(build.extensions.entry_function ?? "")}
                            </div>
                          ) : null}
                          {buildSourceSummary(build) ? (
                            <div className="build-local-cuda" data-testid="build-local-cuda">
                              {buildSourceSummary(build)}
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {hasData ? (
        <section id="diagnosis" className="panel diagnosis" data-testid="diagnosis-panel">
          <div className="section-head">
            <div>
              <h2>诊断归因与规则引导</h2>
              <p className="note">
                timeline / profiling 诊断运行与 timing 运行分列；剖析数字只在本区展示，不进入验收对比图。
              </p>
            </div>
            <span className="section-chip">{matchedRuleCount} 条命中</span>
          </div>
          <div className="rule-guide-panel" data-testid="rule-guide-panel">
            <h3>瓶颈规则指引</h3>
            <p className="note">
              命中规则后可直接按「建议观察计数器 → 排查方向 → 复测图」行动，避免凭感觉调参。
            </p>
            <div className="guide-grid">
              {Object.entries(RULE_GUIDES).map(([ruleId, guide]) => (
                <details key={ruleId} className="guide-detail" data-testid={`rule-doc-${ruleId}`}>
                  <summary>
                    <span>{guide.label}</span>
                    <code>{ruleId}</code>
                  </summary>
                  <p className="sub">{guide.rule}</p>
                  <p>{guide.what}</p>
                  <p className="sub">建议观察：{guide.counters.join(" · ")}</p>
                  <p className="sub">下一步：{guide.next}</p>
                  <p className="sub">复测：{guide.retest}</p>
                </details>
              ))}
            </div>
          </div>
          {selectedRunId ? (
            <p className="note filter-box" data-testid="diagnosis-filter">
              筛选 run {shortHash(selectedRunId)}
              <button
                type="button"
                className="link-button"
                data-testid="diagnosis-clear"
                onClick={() => setSelectedRunId(null)}
              >
                清除筛选
              </button>
            </p>
          ) : null}
          {visibleDiagnoses.length === 0 ? (
            <p className="empty" data-testid="diagnosis-not-run">
              诊断归因：not_run；先执行 warp-gauge diagnose 记录诊断运行。
            </p>
          ) : (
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
                              <p className="sub">复测：{guide.retest}</p>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </article>
              ))}
            </div>
          )}
          {visibleDiagnosticRuns.length > 0 ? (
            <div data-testid="diagnostic-runs">
              <h3>诊断运行（{visibleDiagnosticRuns.length} 条）</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>run_id</th>
                      <th>工具</th>
                      <th>类别</th>
                      <th>状态</th>
                      <th>错误 / 原因</th>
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
      ) : null}

      {timingRuns.length > 0 ? (
        <section id="runs" className="panel">
          <div className="section-head">
            <div>
              <h2>运行记录（{timingRuns.length} 条）</h2>
              <p className="note">
                同一组内的中位延迟、IQR 与 95% CI 由 RunRecord 派生；失败记录保留在表格中。
              </p>
            </div>
            <span className="section-chip">{componentLabel(component)}</span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>实现</th>
                  <th>状态</th>
                  <th>中位延迟</th>
                  <th>IQR</th>
                  <th>95% CI</th>
                  <th>轮数 / 样本</th>
                  <th>record_hash</th>
                  <th>诊断</th>
                </tr>
              </thead>
              <tbody>
                {timingRuns.map((run) => {
                  const view = viewByImpl.get(
                    `${run.component ?? "attention"}:${run.impl_id}`,
                  );
                  const failed = run.status !== "succeeded";
                  return (
                    <tr
                      key={run.run_id}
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
                          data-testid={`run-diagnosis-${run.run_id}`}
                          onClick={() => setSelectedRunId(run.run_id)}
                        >
                          下钻
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </main>
  );
}
