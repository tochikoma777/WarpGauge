// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "./App";
import { draftKey, loadDraft, saveDraft, clearDraft } from "./sourceDrafts";
import type { ChartSpec, DtypeScope, ParetoData } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const HASH = "a".repeat(64);
const BASELINE_SHA = "b".repeat(64);
const LOCAL_IMPL = "c".repeat(64);
const BUILTIN_IMPL = "d".repeat(64);
const BINARY_IMPL = "e".repeat(64);

const dtypeScope: DtypeScope = {
  selected: "fp32",
  available: ["fp32", "fp16"],
  primary: "fp32",
  impl_count_selected: 1,
  impl_count_total: 2,
};

function chart(
  chartType: string,
  title: string,
  data: Record<string, unknown>,
): ChartSpec<unknown> {
  return {
    schema_version: "chart_spec@1",
    chart_id: `${chartType[0].repeat(64)}`.slice(0, 64),
    chart_type: chartType,
    question: "question",
    title,
    component: "attention",
    metric:
      chartType === "pareto"
        ? { name: "latency_ms", unit: "ms", direction: "lower_is_better" }
        : null,
    status: "available",
    reason: null,
    watermark: {
      environment: "RTX 5060",
      env_id: "f".repeat(64),
      protocol_ids: ["1".repeat(64)],
      dtypes: ["fp32"],
      shape_ids: ["mha_base"],
      session_count: 1,
      date_count: 1,
      visibility: "local",
    },
    data,
    failure_points: [],
    source_record_hashes: [HASH],
  };
}

const paretoChart = chart("pareto", "Pareto 图表", {
  dtype: "fp32",
  dtype_scope: dtypeScope,
  points: [
    {
      impl_id: LOCAL_IMPL,
      adapter_version: "local_cuda@1",
      visibility: "private",
      median_ms: 0.15,
      correctness: "passed",
      status: "available",
      reason: null,
      sample_count: 500,
      round_count: 5,
      failure_rate: { total: 0, failed: 0, rate: 0 },
      source_record_hashes: [HASH],
    },
  ],
  failure_rates: {},
} as ParetoData);

const comparisonChart = chart("comparison", "对比图表", {
  dtype: "fp32",
  dtype_scope: dtypeScope,
  series: [],
});

const SOURCES = {
  sources: [
    {
      impl_id: LOCAL_IMPL,
      name: "local-cuda-silu",
      component: "attention",
      language: "cuda_cpp",
      adapter_version: "local_cuda@1",
      visibility: "private",
      source_kind: "local_cuda",
      available: true,
      reason: null,
      editable: true,
      files: [
        {
          path: "silu.cu",
          size_bytes: 20,
          language: "cuda_cpp",
          editable: true,
          sha256: BASELINE_SHA,
        },
      ],
      truncated: false,
    },
    {
      impl_id: BUILTIN_IMPL,
      name: "triton-flash-attention",
      component: "attention",
      language: "triton",
      adapter_version: "triton_attention_fwd@1",
      visibility: "private",
      source_kind: "builtin",
      available: true,
      reason: null,
      editable: false,
      files: [
        {
          path: "adapters/triton_attention.py",
          size_bytes: 30,
          language: "python",
          editable: false,
          sha256: BASELINE_SHA,
        },
      ],
      truncated: false,
    },
    {
      impl_id: BINARY_IMPL,
      name: "local-cuda-binary",
      component: "attention",
      language: "cuda_cpp",
      adapter_version: "local_cuda@1",
      visibility: "private",
      source_kind: "local_cuda",
      available: false,
      reason: "本地 CUDA binary 模式仅登记预编译 .so，未保留源码快照",
      editable: false,
      files: [],
      truncated: false,
    },
  ],
};

const filePayloads: Record<string, Record<string, unknown>> = {
  [`/sources/${LOCAL_IMPL}/file`]: {
    impl_id: LOCAL_IMPL,
    path: "silu.cu",
    language: "cuda_cpp",
    editable: true,
    available: true,
    reason: null,
    content: "extern \"C\" void silu_entry() {}\n",
    sha256: BASELINE_SHA,
    size_bytes: 35,
    truncated: false,
    visibility: "private",
  },
  [`/sources/${BUILTIN_IMPL}/file`]: {
    impl_id: BUILTIN_IMPL,
    path: "adapters/triton_attention.py",
    language: "python",
    editable: false,
    available: true,
    reason: null,
    content: "def triton_attention():\n    pass\n",
    sha256: BASELINE_SHA,
    size_bytes: 40,
    truncated: false,
    visibility: "private",
  },
};

const DEFAULT_PAYLOADS: Record<string, unknown> = {
  "/runs": { runs: [] },
  "/views": { views: [] },
  "/charts": { charts: [paretoChart, comparisonChart] },
  "/diagnosis": { diagnoses: [] },
  "/candidates": { candidates: [] },
  "/builds": { builds: [] },
  "/coverage": {
    component_count: 1,
    covered_count: 1,
    impl_count: 1,
    components: [
      {
        component: "attention",
        covered: true,
        impl_count: 1,
        run_count: 1,
        succeeded: 1,
        failed: 0,
        impls: [],
      },
    ],
  },
  "/environment": null,
  "/manifests": { manifests: [] },
  "/sources": SOURCES,
  ...filePayloads,
};

function stubFetch(overrides: Record<string, unknown> = {}) {
  const payloads = { ...DEFAULT_PAYLOADS, ...overrides };
  const mock = vi.fn(async (input: string) => {
    const path = String(input).split("?")[0];
    const hasExplicit = Object.prototype.hasOwnProperty.call(payloads, path);
    return {
      ok: hasExplicit,
      status: hasExplicit ? 200 : 404,
      json: async () => payloads[path],
    } as Response;
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

async function switchWorkspace(
  container: HTMLElement,
  workspace: "charts" | "source",
) {
  await act(async () => {
    const tab = container.querySelector(
      `[data-testid="simple-workspace-${workspace}"]`,
    ) as HTMLButtonElement | null;
    if (!tab) throw new Error(`missing workspace tab: ${workspace}`);
    tab.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderApp(options: { mode?: string | null; clearStorage?: boolean } = {}) {
  if (options.clearStorage) {
    localStorage.clear();
  }
  if (options.mode) {
    window.history.replaceState({}, "", `/?mode=${options.mode}`);
    localStorage.setItem("wg-view-mode", options.mode);
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<App />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { container, root };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
  try {
    localStorage.clear();
    window.history.replaceState({}, "", "/");
    document.documentElement.removeAttribute("data-theme");
  } catch {
    // ignore
  }
});

describe("dual-mode UI", () => {
  it("defaults to simple mode, hides detailed content, and supports chart type / dtype / detailed jump", async () => {
    const fetchMock = stubFetch();
    const { container, root } = await renderApp({ mode: null, clearStorage: true });

    const shell = container.querySelector('[data-testid="simple-shell"]');
    expect(shell).not.toBeNull();
    expect(container.querySelector('[data-testid="view-mode-toggle"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mode-simple"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector('[data-testid="simple-workspace-charts"]')?.getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector('[data-testid="simple-workspace-source"]')?.getAttribute("aria-selected")).toBe("false");
    expect(container.querySelector('[data-testid="source-workbench"]')).toBeNull();
    expect(container.querySelector('[data-testid="simple-dashboard"]')).not.toBeNull();
    // Simple mode hides detailed header / panels and all export entries.
    expect(container.querySelector('[data-testid="export-report"]')).toBeNull();
    expect(container.querySelector('[data-testid="summary-cards"]')).toBeNull();
    expect(container.querySelector('[data-testid="app-watermark"]')).toBeNull();
    expect(container.querySelector(".sticky-nav")).toBeNull();
    expect(container.querySelector('[data-testid="coverage-panel"]')).toBeNull();
    expect(container.querySelector('[data-testid="export-svg"]')).toBeNull();
    expect(container.querySelector('[data-testid="chart-pareto"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="chart-comparison"]')).toBeNull();

    const chartTypeSelect = container.querySelector(
      '[data-testid="simple-chart-type-select"]',
    ) as HTMLSelectElement;
    expect(chartTypeSelect).not.toBeNull();
    expect(Array.from(chartTypeSelect.options).map((option) => option.value)).toEqual([
      "pareto",
      "comparison",
    ]);
    // Simple dashboard excludes lineage and exposes chart selection as a select.
    expect(Array.from(chartTypeSelect.options).some((option) => option.value === "lineage")).toBe(false);
    await act(async () => {
      chartTypeSelect.value = "comparison";
      chartTypeSelect.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[data-testid="chart-comparison"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="chart-pareto"]')).toBeNull();
    expect(container.querySelector('[data-testid="simple-detail-hint"]')).toBeNull();

    await act(async () => {
      const select = container.querySelector('[data-testid="simple-dtype-select"]') as HTMLSelectElement;
      select.value = "fp16";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const chartCalls = fetchMock.mock.calls
      .map((call) => String(call[0]))
      .filter((url) => url.startsWith("/charts"));
    expect(chartCalls.some((url) => url.includes("dtype=fp16"))).toBe(true);

    await act(async () => {
      (container.querySelector('[data-testid="open-detailed"]') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(container.querySelector('[data-testid="simple-shell"]')).toBeNull();
    expect(container.querySelector('[data-testid="export-report"]')).not.toBeNull();
    expect(container.querySelector('.hero-actions [data-testid="export-report"]')).toBeNull();
    expect(container.querySelector('#charts [data-testid="export-report"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="coverage-panel"]')).not.toBeNull();
    expect(localStorage.getItem("wg-view-mode")).toBe("detailed");
    expect(window.location.search).toContain("mode=detailed");
    act(() => root.unmount());
  });

  it("persists mode in localStorage and honors URL override / invalid fallback", async () => {
    stubFetch();
    localStorage.setItem("wg-view-mode", "detailed");
    let rendered = await renderApp({ mode: null });
    expect(rendered.container.querySelector('[data-testid="simple-shell"]')).toBeNull();
    act(() => rendered.root.unmount());
    document.body.innerHTML = "";

    localStorage.setItem("wg-view-mode", "invalid");
    rendered = await renderApp({ mode: null });
    expect(rendered.container.querySelector('[data-testid="simple-shell"]')).not.toBeNull();
    act(() => rendered.root.unmount());
    document.body.innerHTML = "";

    localStorage.setItem("wg-view-mode", "simple");
    window.history.replaceState({}, "", "/?mode=detailed");
    rendered = await renderApp({ mode: null });
    expect(rendered.container.querySelector('[data-testid="simple-shell"]')).toBeNull();
    expect(rendered.container.querySelector('[data-testid="export-report"]')).not.toBeNull();
    act(() => rendered.root.unmount());
  });

  it("reads all sources read-only and keeps browser drafts for local CUDA only", async () => {
    const fetchMock = stubFetch();
    const { container, root } = await renderApp({ mode: "simple" });
    await switchWorkspace(container, "source");

    // Default first source: editable local CUDA file with textarea.
    const editor = container.querySelector('[data-testid="source-editor"]') as HTMLTextAreaElement;
    expect(editor).not.toBeNull();
    expect(editor.value).toContain("silu_entry");
    expect(container.querySelector('[data-testid="source-highlight"]')?.textContent).toContain("silu_entry");
    expect(
      container.querySelectorAll('[data-testid="source-highlight"] .tok-keyword').length,
    ).toBeGreaterThan(0);
    expect(container.querySelector('[data-testid="source-draft-notice"]')?.textContent).toContain("仅浏览器本地");
    expect(container.querySelector('[data-testid="source-draft-dirty"]')?.textContent).toContain("一致");

    const key = draftKey("attention", LOCAL_IMPL, "silu.cu", BASELINE_SHA);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setter?.call(editor, "extern \"C\" void silu_entry() { /* edited */ }\n");
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[data-testid="source-draft-dirty"]')?.textContent).toContain("差异");
    expect(localStorage.getItem(key)).toContain("edited");
    expect(loadDraft(key)?.content).toContain("edited");

    // Switch to builtin read-only source: viewer, no editor, no reset button.
    await act(async () => {
      const implSelect = container.querySelector('[data-testid="source-impl-select"]') as HTMLSelectElement;
      implSelect.value = BUILTIN_IMPL;
      implSelect.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[data-testid="source-viewer"]')?.textContent).toContain("triton_attention");
    expect(container.querySelector('[data-testid="source-editor"]')).toBeNull();
    expect(
      container.querySelectorAll('[data-testid="source-viewer"] [class^="tok-"]').length,
    ).toBeGreaterThan(0);
    expect(container.querySelector('[data-testid="source-editable-badge"]')?.textContent).toContain("只读");
    expect(container.querySelector('[data-testid="source-reset"]')).toBeNull();

    // Switch to unavailable binary source: explicit reason, no fabricated source.
    await act(async () => {
      const implSelect = container.querySelector('[data-testid="source-impl-select"]') as HTMLSelectElement;
      implSelect.value = BINARY_IMPL;
      implSelect.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[data-testid="source-unavailable"]')?.textContent).toContain("源码不可用");
    expect(container.querySelector('[data-testid="source-unavailable"]')?.textContent).toContain("binary");

    // Switch back to local CUDA: draft restored from localStorage.
    await act(async () => {
      const implSelect = container.querySelector('[data-testid="source-impl-select"]') as HTMLSelectElement;
      implSelect.value = LOCAL_IMPL;
      implSelect.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect((container.querySelector('[data-testid="source-editor"]') as HTMLTextAreaElement).value).toContain("edited");

    // Reset clears draft and restores baseline.
    await act(async () => {
      (container.querySelector('[data-testid="source-reset"]') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect((container.querySelector('[data-testid="source-editor"]') as HTMLTextAreaElement).value).toContain("silu_entry");
    expect((container.querySelector('[data-testid="source-editor"]') as HTMLTextAreaElement).value).not.toContain("edited");
    expect(localStorage.getItem(key)).toBeNull();
    expect(container.querySelector('[data-testid="source-draft-dirty"]')?.textContent).toContain("一致");

    // Sources list requested with include_private=true and broad scope; no write requests.
    const sourceCalls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(sourceCalls.some((url) => url.startsWith("/sources?") && url.includes("component=attention") && url.includes("include_private=true"))).toBe(true);
    act(() => root.unmount());
  });

  it("keeps copy and simple loading / error / retry / empty states", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    let failCharts = true;
    const mock = vi.fn(async (input: string) => {
      const path = String(input).split("?")[0];
      if (path === "/charts") {
        if (failCharts) {
          return { ok: false, status: 500, json: async () => ({}) } as Response;
        }
        return { ok: true, status: 200, json: async () => ({ charts: [] }) } as Response;
      }
      const body = Object.prototype.hasOwnProperty.call(DEFAULT_PAYLOADS, path)
        ? DEFAULT_PAYLOADS[path]
        : null;
      return { ok: Boolean(body), status: body ? 200 : 404, json: async () => body } as Response;
    });
    vi.stubGlobal("fetch", mock);
    const { container, root } = await renderApp({ mode: "simple" });
    expect(container.querySelector('[data-testid="simple-charts-error"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="retry-simple-charts"]')).not.toBeNull();

    await switchWorkspace(container, "source");
    await act(async () => {
      (container.querySelector('[data-testid="source-copy"]') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("silu_entry"));
    expect(container.querySelector('[data-testid="source-copy-status"]')?.textContent).toContain("已复制");

    failCharts = false;
    await switchWorkspace(container, "charts");
    await act(async () => {
      (container.querySelector('[data-testid="retry-simple-charts"]') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[data-testid="simple-charts-error"]')).toBeNull();
    expect(container.querySelector('[data-testid="simple-charts-empty"]')).not.toBeNull();
    act(() => root.unmount());
  });

  it("shows source empty and retry error states truthfully", async () => {
    stubFetch({ "/sources": { sources: [] } });
    let rendered = await renderApp({ mode: "simple" });
    await switchWorkspace(rendered.container, "source");
    expect(
      rendered.container.querySelector('[data-testid="source-empty"]'),
    ).not.toBeNull();
    act(() => rendered.root.unmount());
    document.body.innerHTML = "";

    stubFetch();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const path = String(input).split("?")[0];
        if (path === "/sources") {
          return { ok: false, status: 500, json: async () => ({}) } as Response;
        }
        const body = Object.prototype.hasOwnProperty.call(DEFAULT_PAYLOADS, path)
          ? DEFAULT_PAYLOADS[path]
          : null;
        return { ok: Boolean(body), status: body ? 200 : 404, json: async () => body } as Response;
      }),
    );
    rendered = await renderApp({ mode: "simple" });
    await switchWorkspace(rendered.container, "source");
    expect(rendered.container.querySelector('[data-testid="source-error"]')).not.toBeNull();
    expect(rendered.container.querySelector('[data-testid="retry-sources"]')).not.toBeNull();
    act(() => rendered.root.unmount());
  });
});

describe("sourceDrafts", () => {
  it("scopes keys by component/impl/path/baseline hash and rejects malformed payloads", () => {
    const keyA = draftKey("attention", LOCAL_IMPL, "a/b.cu", BASELINE_SHA);
    const keyB = draftKey("attention", LOCAL_IMPL, "a/b.cu", "c".repeat(64));
    expect(keyA).not.toBe(keyB);
    expect(saveDraft(keyA, "edited", BASELINE_SHA)).toBe(true);
    expect(loadDraft(keyA)?.content).toBe("edited");
    localStorage.setItem(keyB, "{not json");
    expect(loadDraft(keyB)).toBeNull();
    clearDraft(keyA);
    expect(loadDraft(keyA)).toBeNull();
  });
});
