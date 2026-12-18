import { useEffect, useMemo, useRef, useState } from "react";

import { errorMessage, fetchJson, fetchPrivateJson } from "./api";
import CoverageMap from "./CoverageMap";
import { COMPONENT_ORDER, componentLabel } from "./constants";
import { formatWatermark, shortHash } from "./format";
import CandidatesPanel from "./panels/CandidatesPanel";
import ChartsPanel from "./panels/ChartsPanel";
import DiagnosisPanel from "./panels/DiagnosisPanel";
import RunsPanel from "./panels/RunsPanel";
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

type DataKey =
  | "runs"
  | "views"
  | "charts"
  | "diagnosis"
  | "candidates"
  | "builds"
  | "coverage"
  | "environment";

type ThemeMode = "auto" | "light" | "dark";

const EMPTY_COVERAGE: CoverageData = {
  component_count: 0,
  covered_count: 0,
  impl_count: 0,
  components: [],
};

const INITIAL_LOADING: Record<DataKey, boolean> = {
  runs: true,
  views: true,
  charts: true,
  diagnosis: true,
  candidates: true,
  builds: true,
  coverage: true,
  environment: true,
};

const NAV_ITEMS = [
  { id: "coverage", label: "组件覆盖" },
  { id: "charts", label: "图表" },
  { id: "diagnosis", label: "诊断与引导" },
  { id: "candidates", label: "候选与构建" },
  { id: "runs", label: "运行记录" },
];

function preferredTheme(mode: ThemeMode): "light" | "dark" {
  if (mode === "light" || mode === "dark") return mode;
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }
  return "light";
}

function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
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
  const [errors, setErrors] = useState<Partial<Record<DataKey, string | null>>>({});
  const [loading, setLoading] = useState<Record<DataKey, boolean>>(INITIAL_LOADING);
  const [chartsReload, setChartsReload] = useState(0);
  const [componentNotice, setComponentNotice] = useState<string | null>(null);
  const [reportStatus, setReportStatus] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState("coverage");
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
    const applyTheme = () => {
      root.setAttribute("data-theme", preferredTheme(theme));
    };
    applyTheme();
    let cleanup: (() => void) | undefined;
    if (
      theme === "auto" &&
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function"
    ) {
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      if (typeof media.addEventListener === "function") {
        media.addEventListener("change", applyTheme);
        cleanup = () => media.removeEventListener("change", applyTheme);
      } else if (typeof media.addListener === "function") {
        media.addListener(applyTheme);
        cleanup = () => media.removeListener(applyTheme);
      }
    }
    try {
      localStorage.setItem("wg-theme", theme);
    } catch {
      // localStorage may be unavailable in private / test contexts
    }
    return cleanup;
  }, [theme]);

  const setSectionError = (key: DataKey, value: string | null) => {
    setErrors((previous) => ({ ...previous, [key]: value }));
  };

  const fetchSection = async <T,>(
    key: DataKey,
    path: string,
    onData: (payload: T) => void,
  ) => {
    setLoading((previous) => ({ ...previous, [key]: true }));
    setSectionError(key, null);
    try {
      const payload = await fetchPrivateJson<T>(path);
      onData(payload);
    } catch (reason) {
      setSectionError(key, errorMessage(reason));
    } finally {
      setLoading((previous) => ({ ...previous, [key]: false }));
    }
  };

  const loadRuns = () => {
    void fetchSection<{ runs: Run[] }>("runs", "/runs", (payload) => {
      const nextRuns = payload.runs ?? [];
      setRuns(nextRuns);
      if (!manualSelection.current && nextRuns.length > 0) {
        const available = new Set(
          nextRuns.map((run) => run.component ?? "attention"),
        );
        setComponent((previous) =>
          available.has(previous)
            ? previous
            : (nextRuns[0].component ?? "attention"),
        );
      }
    });
  };
  const loadViews = () => {
    void fetchSection<{ views: ViewMetric[] }>("views", "/views", (payload) => {
      setViews(payload.views ?? []);
    });
  };
  const loadDiagnosis = () => {
    void fetchSection<{ diagnoses: Diagnosis[] }>(
      "diagnosis",
      "/diagnosis",
      (payload) => {
        setDiagnoses(payload.diagnoses ?? []);
      },
    );
  };
  const loadCandidates = () => {
    void fetchSection<{ candidates: Candidate[] }>(
      "candidates",
      "/candidates",
      (payload) => {
        setCandidates(payload.candidates ?? []);
      },
    );
  };
  const loadBuilds = () => {
    void fetchSection<{ builds: BuildArtifact[] }>(
      "builds",
      "/builds",
      (payload) => {
        setBuilds(payload.builds ?? []);
      },
    );
  };
  const loadCoverage = () => {
    void fetchSection<CoverageData>("coverage", "/coverage", (payload) => {
      setCoverage(payload && Array.isArray(payload.components) ? payload : EMPTY_COVERAGE);
    });
  };
  const loadEnvironment = () => {
    void fetchSection<Environment | null>(
      "environment",
      "/environment",
      (payload) => {
        setEnvironment(payload ?? null);
      },
    );
  };

  useEffect(() => {
    loadRuns();
    loadViews();
    loadDiagnosis();
    loadCandidates();
    loadBuilds();
    loadCoverage();
    loadEnvironment();
    // Data is loaded once globally; component switches only refetch /charts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let active = true;
    setLoading((previous) => ({ ...previous, charts: true }));
    setSectionError("charts", null);
    fetchPrivateJson<{ charts: ChartSpec<unknown>[] }>(
      `/charts?component=${encodeURIComponent(component)}`,
    )
      .then((payload) => {
        if (!active) return;
        setCharts(payload.charts ?? []);
        setSectionError("charts", null);
      })
      .catch((reason) => {
        if (!active) return;
        setCharts([]);
        setSectionError("charts", errorMessage(reason));
      })
      .finally(() => {
        if (active) {
          setLoading((previous) => ({ ...previous, charts: false }));
        }
      });
    return () => {
      active = false;
    };
  }, [component, chartsReload]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => {
      let current = NAV_ITEMS[0].id;
      for (const item of NAV_ITEMS) {
        const node = document.getElementById(item.id);
        if (!node || typeof node.getBoundingClientRect !== "function") continue;
        const rect = node.getBoundingClientRect();
        if (rect.top <= 160 && rect.bottom > 0) current = item.id;
      }
      setActiveSection(current);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [loading.runs, loading.charts, loading.diagnosis, loading.candidates]);

  const selectComponent = (next: string, options: { scroll?: boolean } = {}) => {
    manualSelection.current = true;
    setComponent(next);
    setComponentNotice(`已切换至 ${componentLabel(next)}`);
    if (options.scroll && typeof document !== "undefined") {
      window.setTimeout(() => {
        const target = document.getElementById("charts");
        if (target && typeof target.scrollIntoView === "function") {
          target.scrollIntoView({
            behavior: reducedMotion() ? "auto" : "smooth",
            block: "start",
          });
        }
      }, 0);
    }
  };

  const focusRunDiagnosis = (runId: string) => {
    setSelectedRunId(runId);
    const target = document.getElementById("diagnosis");
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({
        behavior: reducedMotion() ? "auto" : "smooth",
        block: "start",
      });
    }
  };

  const components = useMemo(() => {
    const covered = new Set<string>(
      coverage?.components.map((item) => item.component) ?? [],
    );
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
    if (!selectedRunId) return diagnosticRuns;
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
    if (!selectedRunId) return diagnoses;
    return diagnoses.filter(
      (diagnosis) =>
        diagnosis.run_id === selectedRunId ||
        diagnosis.parent_run_id === selectedRunId,
    );
  }, [diagnoses, selectedRunId]);

  const hasData =
    runs.length > 0 || charts.some((chart) => chart.source_record_hashes.length > 0);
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
  const anyLoading = Object.values(loading).some(Boolean);
  const showInitialLoading = anyLoading && !hasData && !errors.runs;
  const showEmpty = !hasData && !anyLoading && !errors.runs && !errors.charts;
  const showChartsPanel =
    hasData || loading.charts || Boolean(errors.charts) || charts.length > 0;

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
        fetchJson<{ runs: Run[] }>("/runs"),
        fetchJson<{ views: ViewMetric[] }>("/views"),
        fetchJson<{ charts: ChartSpec<unknown>[] }>(
          `/charts?component=${encodeURIComponent(component)}`,
        ),
        fetchJson<{ diagnoses: Diagnosis[] }>("/diagnosis"),
        fetchJson<{ candidates: Candidate[] }>("/candidates"),
        fetchJson<{ builds: BuildArtifact[] }>("/builds"),
        fetchJson<CoverageData>("/coverage"),
        fetchJson<Environment | null>("/environment"),
      ]);
      const html = buildReportHtml({
        component,
        views: viewPayload.views ?? [],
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
      setReportStatus(`报告生成失败：${errorMessage(reason)}`);
    }
  };

  const themeLabel = theme === "auto" ? "自动" : theme === "light" ? "浅色" : "深色";
  const visibleNav = NAV_ITEMS.filter((item) => {
    if (item.id === "charts") return showChartsPanel;
    if (item.id === "diagnosis") return hasData || Boolean(errors.diagnosis);
    if (item.id === "runs") return timingRuns.length > 0;
    return true;
  });

  return (
    <>
      <a className="skip-link" href="#main-content">
        跳到主要内容
      </a>
      <main id="main-content" className="app-shell">
        <header className="hero compact-hero">
          <div className="hero-top">
            <div className="brand">
              <span className="brand-mark" aria-hidden="true">
                WG
              </span>
              <div>
                <p className="eyebrow">A Trustworthy LLM Kernel Lab</p>
                <h1>WarpGauge · {componentLabel(component)}</h1>
              </div>
            </div>
            <div className="hero-actions">
              <label className="component-picker">
                <span className="picker-label">组件</span>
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
                导出公开报告
              </button>
              <button
                type="button"
                className="ghost-button"
                data-testid="theme-toggle"
                aria-label={`切换主题，当前${themeLabel}`}
                onClick={() =>
                  setTheme(theme === "auto" ? "light" : theme === "light" ? "dark" : "auto")
                }
                title="点击切换主题：自动 → 浅色 → 深色 → 自动"
              >
                切换主题：{themeLabel}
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
            <span
              className="component-feedback"
              role="status"
              aria-live="polite"
              data-testid="component-feedback"
            >
              {componentNotice ?? ""}
            </span>
            {reportStatus ? (
              <span
                className="report-status"
                role="status"
                aria-live="polite"
                data-testid="report-status"
              >
                {reportStatus}
              </span>
            ) : null}
          </div>
          <div className="stat-row" data-testid="summary-cards">
            <div className="stat-card">
              <span className="stat-label">当前组件运行</span>
              <strong>{timingRuns.length}</strong>
              <span className="stat-hint">timing 记录（失败保留）</span>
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
          {errors.environment ? (
            <p className="note error" role="alert" data-testid="environment-error">
              读取环境失败：{errors.environment}{" "}
              <button
                type="button"
                className="link-button"
                data-testid="retry-environment"
                onClick={loadEnvironment}
              >
                重试
              </button>
            </p>
          ) : null}
        </header>

        <nav className="quick-nav sticky-nav" aria-label="页面导航">
          {visibleNav.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              className={activeSection === item.id ? "active" : undefined}
              aria-current={activeSection === item.id ? "location" : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>

        {errors.runs ? (
          <div className="banner error" role="alert" data-testid="app-error">
            读取失败：{errors.runs}{" "}
            <button
              type="button"
              className="link-button"
              data-testid="retry-runs"
              onClick={loadRuns}
            >
              重试
            </button>
          </div>
        ) : null}

        {showInitialLoading ? (
          <p
            className="loading-state"
            role="status"
            aria-live="polite"
            aria-busy="true"
            data-testid="app-loading"
          >
            正在读取只读 API 数据…
          </p>
        ) : null}

        {showEmpty ? (
          <p className="empty banner" data-testid="app-empty">
            暂无运行记录：先执行 warp-gauge run --recipe recipes/attention_smoke.json --data tmp/runs。
          </p>
        ) : null}

        <div id="coverage">
          <CoverageMap
            coverage={coverage}
            selectedComponent={component}
            onSelect={(next) => selectComponent(next, { scroll: true })}
            loading={loading.coverage}
            error={errors.coverage ?? null}
            onRetry={loadCoverage}
          />
        </div>

        {showChartsPanel ? (
          <ChartsPanel
            component={component}
            charts={charts}
            loading={loading.charts}
            error={errors.charts ?? null}
            onRetry={() => setChartsReload((value) => value + 1)}
            onSelectRun={focusRunDiagnosis}
          />
        ) : null}

        {hasData || errors.diagnosis ? (
          <DiagnosisPanel
            diagnoses={diagnoses}
            visibleDiagnoses={visibleDiagnoses}
            visibleDiagnosticRuns={visibleDiagnosticRuns}
            selectedRunId={selectedRunId}
            matchedRuleCount={matchedRuleCount}
            loading={loading.diagnosis}
            error={errors.diagnosis ?? null}
            onRetry={loadDiagnosis}
            onClearFilter={() => setSelectedRunId(null)}
          />
        ) : null}

        <CandidatesPanel
          candidates={candidates}
          builds={builds}
          buildsByCandidate={buildsByCandidate}
          loading={loading.candidates || loading.builds}
          candidatesError={errors.candidates ?? null}
          buildsError={errors.builds ?? null}
          onRetryCandidates={loadCandidates}
          onRetryBuilds={loadBuilds}
        />

        <RunsPanel
          timingRuns={timingRuns}
          viewByImpl={viewByImpl}
          component={component}
          viewsLoading={loading.views}
          viewsError={errors.views ?? null}
          onRetryViews={loadViews}
          onFocusRunDiagnosis={focusRunDiagnosis}
        />
      </main>
    </>
  );
}
