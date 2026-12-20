import { useEffect, useMemo, useRef, useState } from "react";

import { errorMessage, fetchJson, fetchPrivateJson } from "./api";
import CoverageMap from "./CoverageMap";
import { COMPONENT_ORDER, componentLabel } from "./constants";
import { shortHash } from "./format";
import CandidatesPanel from "./panels/CandidatesPanel";
import ChartsPanel from "./panels/ChartsPanel";
import DiagnosisPanel from "./panels/DiagnosisPanel";
import RevisionsPanel from "./panels/RevisionsPanel";
import RunsPanel from "./panels/RunsPanel";
import { buildReportHtml, downloadHtml } from "./report";
import SimpleDashboard from "./SimpleDashboard";
import SourceWorkbench from "./SourceWorkbench";
import type {
  BuildArtifact,
  Candidate,
  ChartSpec,
  CoverageData,
  Diagnosis,
  Environment,
  ManifestRecord,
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
  | "environment"
  | "manifests";

type ThemeMode = "auto" | "light" | "dark";

type ViewMode = "simple" | "detailed";
type SimpleWorkspace = "charts" | "source";

const VIEW_MODE_STORAGE_KEY = "wg-view-mode";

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
  manifests: true,
};

const NAV_ITEMS = [
  { id: "coverage", label: "组件覆盖" },
  { id: "charts", label: "图表" },
  { id: "diagnosis", label: "诊断与引导" },
  { id: "candidates", label: "候选与构建" },
  { id: "runs", label: "运行记录" },
];

function initialViewMode(): ViewMode {
  if (typeof window !== "undefined") {
    try {
      const param = new URLSearchParams(window.location.search).get("mode");
      if (param === "simple" || param === "detailed") return param;
    } catch {
      // ignore malformed URL in test contexts
    }
  }
  try {
    const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (saved === "simple" || saved === "detailed") return saved;
  } catch {
    // localStorage may be unavailable
  }
  return "simple";
}

function persistViewMode(mode: ViewMode): void {
  try {
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // localStorage may be unavailable
  }
  if (typeof window !== "undefined") {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("mode", mode);
      window.history.replaceState(
        {},
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
    } catch {
      // history may be unavailable
    }
  }
}

function ModeToggle({
  mode,
  onChange,
}: {
  mode: ViewMode;
  onChange: (mode: ViewMode) => void;
}) {
  return (
    <div
      className="mode-toggle"
      role="group"
      aria-label="界面模式"
      data-testid="view-mode-toggle"
    >
      <button
        type="button"
        className={`segmented-button${mode === "simple" ? " active" : ""}`}
        data-testid="mode-simple"
        aria-pressed={mode === "simple"}
        onClick={() => onChange("simple")}
      >
        简洁版
      </button>
      <button
        type="button"
        className={`segmented-button${mode === "detailed" ? " active" : ""}`}
        data-testid="mode-detailed"
        aria-pressed={mode === "detailed"}
        onClick={() => onChange("detailed")}
      >
        详细版
      </button>
    </div>
  );
}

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
  const [manifests, setManifests] = useState<ManifestRecord[]>([]);
  const [component, setComponent] = useState("attention");
  const [chartDtype, setChartDtype] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [highlightLineageRunId, setHighlightLineageRunId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<DataKey, string | null>>>({});
  const [loading, setLoading] = useState<Record<DataKey, boolean>>(INITIAL_LOADING);
  const [chartsReload, setChartsReload] = useState(0);
  const [componentNotice, setComponentNotice] = useState<string | null>(null);
  const [reportStatus, setReportStatus] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState("coverage");
  const [viewMode, setViewMode] = useState<ViewMode>(() => initialViewMode());
  const [simpleWorkspace, setSimpleWorkspace] = useState<SimpleWorkspace>("charts");
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);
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

  useEffect(() => {
    if (viewMode !== "detailed" || !pendingScrollId) return;
    const timer = window.setTimeout(() => {
      const target = document.getElementById(pendingScrollId);
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({
          behavior: reducedMotion() ? "auto" : "smooth",
          block: "start",
        });
      }
      setPendingScrollId(null);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [pendingScrollId, viewMode]);

  const changeViewMode = (next: ViewMode, scrollId?: string) => {
    setViewMode(next);
    persistViewMode(next);
    if (scrollId) setPendingScrollId(scrollId);
  };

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
  const loadManifests = () => {
    void fetchSection<{ manifests: ManifestRecord[] }>(
      "manifests",
      "/manifests",
      (payload) => {
        setManifests(Array.isArray(payload?.manifests) ? payload.manifests : []);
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
    loadManifests();
    // Data is loaded once globally; component switches only refetch /charts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setChartDtype(null);
  }, [component]);

  useEffect(() => {
    let active = true;
    setLoading((previous) => ({ ...previous, charts: true }));
    setSectionError("charts", null);
    const dtypeQuery = chartDtype
      ? `&dtype=${encodeURIComponent(chartDtype)}`
      : "";
    fetchPrivateJson<{ charts: ChartSpec<unknown>[] }>(
      `/charts?component=${encodeURIComponent(component)}${dtypeQuery}`,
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
  }, [component, chartsReload, chartDtype]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => {
      const viewportHeight =
        typeof window !== "undefined" ? window.innerHeight : 1000;
      let current: string | null = null;
      let bestVisible = -1;
      for (const item of NAV_ITEMS) {
        const node = document.getElementById(item.id);
        if (!node || typeof node.getBoundingClientRect !== "function") continue;
        const rect = node.getBoundingClientRect();
        const visible = Math.max(
          0,
          Math.min(rect.bottom, viewportHeight) - Math.max(rect.top, 0),
        );
        if (visible > bestVisible) {
          bestVisible = visible;
          current = item.id;
        }
      }
      setActiveSection(current ?? NAV_ITEMS[0].id);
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

  useEffect(() => {
    if (!selectedRunId || typeof document === "undefined") return;
    const timer = window.setTimeout(() => {
      const entry = document.querySelector(
        '[data-testid="diagnosis-entry"].selected',
      );
      if (entry && typeof entry.scrollIntoView === "function") {
        entry.scrollIntoView({
          behavior: reducedMotion() ? "auto" : "smooth",
          block: "center",
        });
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [selectedRunId]);

  const focusRunLineage = (runId: string) => {
    setHighlightLineageRunId(runId);
    if (typeof document === "undefined") return;
    window.setTimeout(() => {
      const entry = document.querySelector(
        `[data-testid="lineage-entry-${runId}"]`,
      );
      if (entry && typeof entry.scrollIntoView === "function") {
        entry.scrollIntoView({
          behavior: reducedMotion() ? "auto" : "smooth",
          block: "center",
        });
      }
    }, 80);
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

  const manifestById = useMemo(() => {
    const mapping = new Map<string, ManifestRecord["manifest"]>();
    for (const item of manifests) mapping.set(item.impl_id, item.manifest);
    return mapping;
  }, [manifests]);

  const availableDtypes = useMemo(
    () =>
      Array.from(
        new Set(
          timingRuns
            .map((run) => run.dtype)
            .filter((dtype): dtype is string => typeof dtype === "string" && dtype.length > 0),
        ),
      ).sort(),
    [timingRuns],
  );

  const globalWatermark = useMemo(() => {
    const sessions = new Set(
      timingRuns.map((run) => run.started_at).filter((value): value is string => Boolean(value)),
    );
    const dates = new Set([...sessions].map((session) => session.slice(0, 10)));
    const dtypes = Array.from(
      new Set(timingRuns.map((run) => run.dtype).filter((value): value is string => Boolean(value))),
    ).sort();
    const impls = new Set(timingRuns.map((run) => run.impl_id));
    const protocols = new Set(
      charts[0]?.watermark.protocol_ids ?? [],
    );
    const hasPrivateLocal =
      runs.some((run) => run.visibility === "private" || run.visibility === "closed") ||
      candidates.some((item) => item.visibility === "private" || item.visibility === "closed") ||
      builds.some((item) => item.visibility === "private" || item.visibility === "closed") ||
      timingRuns.some((run) => run.visibility === "private" || run.visibility === "closed");
    return {
      gpu: environment?.gpu ?? charts[0]?.watermark.environment ?? "环境未记录",
      driver: environment?.driver,
      pytorch: environment?.pytorch,
      triton: environment?.triton,
      sm: environment?.sm,
      protocolIds: protocols,
      dtypes,
      implCount: impls.size,
      sessions: sessions.size,
      dates: dates.size,
      hasPrivateLocal,
    };
  }, [charts, candidates, environment, runs, timingRuns]);

  const failedTimingRuns = useMemo(
    () => timingRuns.filter((run) => run.status !== "succeeded"),
    [timingRuns],
  );
  const failedDiagnosticRuns = useMemo(
    () => runs.filter((run) => run.run_class !== "timing" && run.status !== "succeeded"),
    [runs],
  );
  const failedRunIds = useMemo(
    () =>
      new Set(
        [...failedTimingRuns, ...failedDiagnosticRuns].map((run) => run.run_id),
      ),
    [failedDiagnosticRuns, failedTimingRuns],
  );
  const diagnosedRunIds = useMemo(() => {
    const ids = new Set<string>();
    for (const diagnosis of diagnoses) {
      ids.add(diagnosis.run_id);
      if (diagnosis.parent_run_id) ids.add(diagnosis.parent_run_id);
    }
    return ids;
  }, [diagnoses]);

  const hasAnyPrivateData =
    runs.some((run) => run.visibility === "private" || run.visibility === "closed") ||
    candidates.some((item) => item.visibility === "private" || item.visibility === "closed") ||
    builds.some((item) => item.visibility === "private" || item.visibility === "closed");
  const hasData =
    runs.length > 0 || charts.some((chart) => chart.source_record_hashes.length > 0);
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
          `/charts?component=${encodeURIComponent(component)}${chartDtype ? `&dtype=${encodeURIComponent(chartDtype)}` : ""}`,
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
        filteredPrivateLocal: hasAnyPrivateData,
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

  if (viewMode === "simple") {
    return (
      <>
        <a className="skip-link" href="#main-content">
          跳到主要内容
        </a>
        <main
          id="main-content"
          className="app-shell simple-shell"
          data-testid="simple-shell"
          data-view-mode="simple"
        >
          <header className="hero compact-hero simple-hero">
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
                <ModeToggle mode={viewMode} onChange={changeViewMode} />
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
          </header>
          {errors.runs ? (
            <div className="banner error" role="alert" data-testid="simple-runs-error">
              读取失败：{errors.runs}{" "}
              <button
                type="button"
                className="link-button"
                data-testid="retry-simple-runs"
                onClick={loadRuns}
              >
                重试
              </button>
            </div>
          ) : null}
          <div className="simple-workspace-tabs" role="tablist" aria-label="简洁版工作区">
            <button
              type="button"
              role="tab"
              className="simple-workspace-tab"
              data-testid="simple-workspace-charts"
              aria-selected={simpleWorkspace === "charts"}
              onClick={() => setSimpleWorkspace("charts")}
            >
              性能图表
            </button>
            <button
              type="button"
              role="tab"
              className="simple-workspace-tab"
              data-testid="simple-workspace-source"
              aria-selected={simpleWorkspace === "source"}
              onClick={() => setSimpleWorkspace("source")}
            >
              源码实验
            </button>
          </div>
          <div className="simple-workspace-full">
            {simpleWorkspace === "source" ? (
              <SourceWorkbench component={component} />
            ) : (
              <SimpleDashboard
                component={component}
                charts={charts}
                loading={loading.charts}
                error={errors.charts ?? null}
                onRetry={() => setChartsReload((value) => value + 1)}
                onSelectRun={focusRunDiagnosis}
                manifests={manifestById}
                availableDtypes={availableDtypes}
                selectedDtype={chartDtype ?? availableDtypes[0] ?? null}
                onSelectDtype={setChartDtype}
                diagnosedRunIds={diagnosedRunIds}
                highlightLineageRunId={highlightLineageRunId}
                onOpenDetailed={(chartType) =>
                  changeViewMode("detailed", `chart-${chartType}`)
                }
              />
            )}
          </div>
        </main>
      </>
    );
  }

  return (
    <>
      <a className="skip-link" href="#main-content">
        跳到主要内容
      </a>
      <main id="main-content" className="app-shell" data-view-mode="detailed">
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
              <ModeToggle mode={viewMode} onChange={changeViewMode} />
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
            <p className="watermark" data-testid="app-environment">
              <span className="meta-label">环境参数</span>
              {[
                globalWatermark.gpu,
                globalWatermark.driver ? `驱动 ${globalWatermark.driver}` : null,
                globalWatermark.sm ? `SM ${globalWatermark.sm}` : null,
                globalWatermark.pytorch ? `PyTorch ${globalWatermark.pytorch}` : null,
                globalWatermark.triton ? `Triton ${globalWatermark.triton}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <p className="watermark" data-testid="app-watermark">
              <span className="meta-label">测量水印</span>
              {[
                `协议 ${globalWatermark.protocolIds.size ? Array.from(globalWatermark.protocolIds).map(shortHash).join(", ") : "未记录"}`,
                `dtype ${globalWatermark.dtypes.length ? globalWatermark.dtypes.join(", ") : "未记录"}`,
                `实现 ${globalWatermark.implCount}`,
                `会话 ${globalWatermark.sessions} · 日期 ${globalWatermark.dates}`,
                globalWatermark.hasPrivateLocal ? "本地私有模式" : "公开视图",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <span
              className="component-feedback"
              role="status"
              aria-live="polite"
              data-testid="component-feedback"
            >
              {componentNotice ?? ""}
            </span>
          </div>
          <div className="stat-row" data-testid="summary-cards">
            <div className="stat-card">
              <span className="stat-label">当前组件运行</span>
              <strong>{timingRuns.length}</strong>
              <span className="stat-hint">当前组件 timing 记录（失败保留）</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">失败保留</span>
              <strong>{failedRunIds.size}</strong>
              <span className="stat-hint">
                timing 失败 {failedTimingRuns.length} · 诊断失败 {failedDiagnosticRuns.length}（唯一记录去重）
              </span>
            </div>
            <div className="stat-card">
              <span className="stat-label">候选 / 构建</span>
              <strong>
                {candidates.length} / {builds.length}
              </strong>
              <span className="stat-hint">全局数量（不随组件过滤）· 人工闸门驱动</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">诊断命中</span>
              <strong>{matchedRuleCount}</strong>
              <span className="stat-hint">{diagnoses.length} 条诊断报告累计命中</span>
            </div>
          </div>
          <details className="kpi-help" data-testid="kpi-explanation">
            <summary>KPI 口径说明</summary>
            <ul>
              <li>当前组件运行：当前组件全部 timing 记录数（含失败记录，失败不删除）。</li>
              <li>失败保留：当前组件 timing 失败记录 + 全部诊断失败记录，按唯一 run_id / record 去重（不再累加每张图的失败点，避免重复计数）。</li>
              <li>候选 / 构建：全局候选卡数与构建尝试数（含失败尝试），不按当前组件过滤。</li>
              <li>诊断命中：全部诊断报告中 status=matched 的规则命中次数（同一规则多报告累计，不等于唯一规则数）。</li>
            </ul>
          </details>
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
            manifests={manifestById}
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
            manifests={manifestById}
            availableDtypes={availableDtypes}
            selectedDtype={chartDtype ?? availableDtypes[0] ?? null}
            onSelectDtype={setChartDtype}
            diagnosedRunIds={diagnosedRunIds}
            highlightLineageRunId={highlightLineageRunId}
            onExportReport={exportReport}
            reportStatus={reportStatus}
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

        <RevisionsPanel />

        <RunsPanel
          timingRuns={timingRuns}
          viewByImpl={viewByImpl}
          component={component}
          viewsLoading={loading.views}
          viewsError={errors.views ?? null}
          onRetryViews={loadViews}
          onFocusRunDiagnosis={focusRunDiagnosis}
          onFocusRunLineage={focusRunLineage}
          diagnoses={diagnoses}
          manifests={manifestById}
        />
      </main>
    </>
  );
}
