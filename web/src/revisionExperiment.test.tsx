// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import RevisionsPanel from "./panels/RevisionsPanel";
import SourceWorkbench from "./SourceWorkbench";
import type { Evaluation, Revision, SourcePreview } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const IMPL_ID = "c".repeat(64);
const REVISION_ID = "d".repeat(64);
const CONTENT_HASH = "e".repeat(64);
const TREE_HASH = "f".repeat(64);
const PREVIEW_ID = "1".repeat(64);
const EVAL_ID = "2".repeat(64);
const LABEL_ID = "3".repeat(64);
const RUN_ID = "018f0000-0000-7000-8000-000000000001";

const RECIPE = {
  component: "activation",
  shape_id: "act_1d_odd",
  dtype: "fp32",
  seed: 0,
  distribution: "normal",
};

function revision(): Revision {
  return {
    schema_version: "source_revision@1",
    revision_id: REVISION_ID,
    content_hash: CONTENT_HASH,
    source_tree_hash: TREE_HASH,
    impl_id: IMPL_ID,
    baseline_impl_id: IMPL_ID,
    component: "activation",
    name: "local-cuda-example-silu",
    language: "cuda_cpp",
    adapter_version: "local_cuda@1",
    visibility: "private",
    baseline_visibility: "private",
    baseline_source_tree_hash: TREE_HASH,
    parent_revision_id: null,
    created_at: "2026-12-20T10:00:00Z",
    created_by: "local-user",
    source: "browser_draft",
    change_count: 1,
    changes: [
      {
        path: "silu.cu",
        change: "modified",
        baseline_sha256: "4".repeat(64),
        new_sha256: "5".repeat(64),
      },
    ],
    file_count: 1,
    immutable: true,
  };
}

function revisionDetail(): Revision {
  return {
    ...revision(),
    files: [
      { path: "silu.cu", sha256: "5".repeat(64), size_bytes: 20, editable: true },
    ],
    diff: [
      {
        path: "silu.cu",
        change: "modified",
        baseline_sha256: "4".repeat(64),
        new_sha256: "5".repeat(64),
        unified_diff: "--- baseline/silu.cu\n+++ revision/silu.cu\n-// baseline\n+// edited\n",
      },
    ],
  };
}

function evaluation(overrides: Partial<Evaluation> = {}): Evaluation {
  return {
    schema_version: "source_evaluation@1",
    evaluation_id: EVAL_ID,
    revision_id: REVISION_ID,
    impl_id: IMPL_ID,
    component: "activation",
    visibility: "private",
    recipe: RECIPE,
    approved_by: "负责人",
    requested_by: "local-user",
    status: "succeeded",
    stage: "completed",
    reason: null,
    gate_status: "passed",
    build_status: "built",
    candidate_id: "6".repeat(64),
    gate_decision_id: "7".repeat(64),
    build_artifact_id: "8".repeat(64),
    run_id: RUN_ID,
    record_hash: "9".repeat(64),
    metrics: {
      median_ms: 0.011,
      p95_ms: 0.049,
      sample_count: 500,
      round_count: 5,
    },
    history: [
      { status: "pending", at: "2026-12-20T10:01:00Z" },
      { status: "running", at: "2026-12-20T10:01:01Z" },
      { status: "succeeded", at: "2026-12-20T10:01:02Z" },
    ],
    created_at: "2026-12-20T10:01:00Z",
    updated_at: "2026-12-20T10:01:02Z",
    label: null,
    latest_label: null,
    label_display: "待标注",
    label_status: "pending",
    labels: [],
    ...overrides,
  };
}

function response(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as Response;
}

async function clickTestId(container: HTMLElement, testId: string) {
  await act(async () => {
    const node = container.querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement | null;
    if (!node) throw new Error(`missing test id: ${testId}`);
    node.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(node: React.ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(node);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { container, root };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("source experiment workflow UI", () => {
  it("saves a confirmed revision, shows diff, runs non-formal preview and formal evaluation with human label", async () => {
    const revisions: Revision[] = [];
    const previews: SourcePreview[] = [];
    const evaluations: Evaluation[] = [];
    const calls: { url: string; method: string; body: unknown }[] = [];

    const mock = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      const path = url.split("?")[0];
      const method = init?.method || "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });
      if (path === "/sources") {
        return response({
          sources: [
            {
              impl_id: IMPL_ID,
              name: "local-cuda-example-silu",
              component: "activation",
              language: "cuda_cpp",
              adapter_version: "local_cuda@1",
              visibility: "private",
              source_kind: "local_cuda",
              available: true,
              reason: null,
              editable: true,
              files: [
                { path: "silu.cu", size_bytes: 20, language: "cuda_cpp", editable: true, sha256: "4".repeat(64) },
              ],
              truncated: false,
            },
          ],
        });
      }
      if (path === `/sources/${IMPL_ID}/file`) {
        return response({
          impl_id: IMPL_ID,
          path: "silu.cu",
          language: "cuda_cpp",
          editable: true,
          available: true,
          reason: null,
          content: "// baseline\n",
          sha256: "4".repeat(64),
          size_bytes: 11,
          truncated: false,
          visibility: "private",
        });
      }
      if (path === "/revisions" && method === "GET") {
        return response({ revisions });
      }
      if (path === "/revisions" && method === "POST") {
        const item = revision();
        revisions.push(item);
        return response({ created: true, revision: revisionDetail() });
      }
      if (path === `/revisions/${REVISION_ID}`) {
        return response(revisionDetail());
      }
      if (path === `/revisions/${REVISION_ID}/preview` && method === "POST") {
        const preview: SourcePreview = {
          schema_version: "source_preview@1",
          preview_id: PREVIEW_ID,
          revision_id: REVISION_ID,
          impl_id: IMPL_ID,
          component: "activation",
          visibility: "private",
          recipe: RECIPE,
          formal: false,
          non_formal: true,
          not_recorded: true,
          recorded: false,
          writes_formal_records: false,
          status: "succeeded",
          reason: null,
          gate_status: "passed",
          build_status: "built",
          metrics: { median_ms: 0.01, p95_ms: 0.02, sample_count: 500, round_count: 5 },
          log_excerpt: "preview sandbox log",
          created_at: "2026-12-20T10:00:30Z",
          requested_by: "local-user",
        };
        previews.push(preview);
        return response(preview);
      }
      if (path === "/previews") {
        return response({ previews });
      }
      if (path === "/evaluations" && method === "GET") {
        return response({ evaluations });
      }
      if (path === `/revisions/${REVISION_ID}/evaluations` && method === "POST") {
        const item = evaluation();
        evaluations.push(item);
        return response(item);
      }
      if (path === `/evaluations/${EVAL_ID}/labels` && method === "POST") {
        const label = {
          schema_version: "human_label@1",
          label_id: LABEL_ID,
          evaluation_id: EVAL_ID,
          revision_id: REVISION_ID,
          run_id: RUN_ID,
          record_hash: "9".repeat(64),
          label: "positive_optimization",
          label_display: "正优化",
          labeler: "负责人",
          reason: "更稳定",
          created_at: "2026-12-20T10:02:00Z",
          visibility: "private",
        };
        evaluations[0] = {
          ...evaluations[0],
          label,
          latest_label: label,
          label_display: "正优化",
          label_status: "labeled",
          labels: [label],
        };
        return response({ created: true, label });
      }
      return response({ detail: "not found" }, 404);
    });
    vi.stubGlobal("fetch", mock);

    const { container, root } = await render(
      <SourceWorkbench component="activation" />,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const editor = container.querySelector('[data-testid="source-editor"]') as HTMLTextAreaElement;
    expect(editor).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setter?.call(editor, "// edited\n");
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(
      container.querySelector('[data-testid="experiment-toggle"]')?.textContent,
    ).toContain("未保存");
    expect(container.querySelector('[data-testid="revision-experiment"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="experiment-drawer"]')).toBeNull();
    await clickTestId(container, "experiment-toggle");
    expect(
      container.querySelector('[data-testid="draft-unsaved-badge"]')?.textContent,
    ).toContain("未保存");

    // Save requires explicit confirmation.
    await clickTestId(container, "save-revision-button");
    expect(container.querySelector('[data-testid="save-revision-confirm-text"]')).not.toBeNull();
    expect(
      calls.filter((call) => call.method === "POST" && call.url.startsWith("/revisions")).length,
    ).toBe(0);
    await act(async () => {
      (container.querySelector('[data-testid="confirm-save-revision"]') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const saveCall = calls.find(
      (call) => call.method === "POST" && call.url.split("?")[0] === "/revisions",
    );
    expect(saveCall).toBeTruthy();
    expect(saveCall?.body).toMatchObject({
      impl_id: IMPL_ID,
      files: { "silu.cu": "// edited\n" },
      created_by: "local-user",
    });
    expect(
      container.querySelector('[data-testid="draft-unsaved-badge"]')?.textContent,
    ).toContain("已保存为修订");
    expect(container.querySelector('[data-testid="revision-detail"]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="revision-diff"]')?.textContent,
    ).toContain("+// edited");

    // Preview is explicit and visibly non-formal.
    await clickTestId(container, "experiment-tab-preview");
    expect(
      container.querySelector('[data-testid="preview-nonformal-note"]')?.textContent,
    ).toContain("不写入正式记录");
    await act(async () => {
      (container.querySelector('[data-testid="revision-preview-button"]') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(
      container.querySelector('[data-testid="revision-preview-status"]')?.textContent,
    ).toContain("预览成功");
    expect(
      container.querySelector('[data-testid="revision-preview-result"]')?.textContent,
    ).toContain("formal=false");
    expect(
      container.querySelector('[data-testid="revision-preview-metrics"]')?.textContent,
    ).toContain("0.01");

    // Formal evaluation is blocked until a human approver is supplied.
    await clickTestId(container, "experiment-tab-evaluation");
    const evaluateButton = container.querySelector(
      '[data-testid="revision-evaluate-button"]',
    ) as HTMLButtonElement;
    expect(evaluateButton.disabled).toBe(true);
    const approver = container.querySelector(
      '[data-testid="evaluation-approver"]',
    ) as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(approver, "负责人");
      approver.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(evaluateButton.disabled).toBe(false);
    await act(async () => {
      evaluateButton.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const evalCall = calls.find(
      (call) =>
        call.method === "POST" &&
        call.url.split("?")[0] === `/revisions/${REVISION_ID}/evaluations`,
    );
    expect(evalCall?.body).toMatchObject({ approved_by: "负责人", recipe: RECIPE });
    expect(
      container.querySelector('[data-testid="evaluation-status"]')?.textContent,
    ).toContain("succeeded");
    expect(
      container.querySelector('[data-testid="evaluation-gate"]')?.textContent,
    ).toContain("passed");
    expect(
      container.querySelector('[data-testid="evaluation-label-display"]')?.textContent,
    ).toContain("待标注");

    // Human label form appends and displays the latest label.
    await act(async () => {
      (container.querySelector('[data-testid="open-label-form"]') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const labelerInput = container.querySelector('[data-testid="label-labeler"]') as HTMLInputElement;
    const reasonInput = container.querySelector('[data-testid="label-reason"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(labelerInput, "负责人");
      labelerInput.dispatchEvent(new Event("input", { bubbles: true }));
      setter?.call(reasonInput, "更稳定");
      reasonInput.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      (container.querySelector('[data-testid="label-submit"]') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const labelCall = calls.find(
      (call) => call.method === "POST" && call.url.split("?")[0].endsWith("/labels"),
    );
    expect(labelCall?.body).toMatchObject({
      label: "positive_optimization",
      labeler: "负责人",
      reason: "更稳定",
    });
    expect(
      container.querySelector('[data-testid="evaluation-label-display"]')?.textContent,
    ).toContain("正优化");
    act(() => root.unmount());
  });

  it("shows save and preview errors without pretending success", async () => {
    const mock = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      const path = url.split("?")[0];
      const method = init?.method || "GET";
      if (path === "/sources") {
        return response({
          sources: [
            {
              impl_id: IMPL_ID,
              name: "local-cuda-example-silu",
              component: "activation",
              language: "cuda_cpp",
              adapter_version: "local_cuda@1",
              visibility: "private",
              source_kind: "local_cuda",
              available: true,
              reason: null,
              editable: true,
              files: [
                { path: "silu.cu", size_bytes: 20, language: "cuda_cpp", editable: true, sha256: "4".repeat(64) },
              ],
              truncated: false,
            },
          ],
        });
      }
      if (path === `/sources/${IMPL_ID}/file`) {
        return response({
          impl_id: IMPL_ID,
          path: "silu.cu",
          language: "cuda_cpp",
          editable: true,
          available: true,
          reason: null,
          content: "// baseline\n",
          sha256: "4".repeat(64),
          size_bytes: 11,
          truncated: false,
          visibility: "private",
        });
      }
      if (path === "/revisions" && method === "GET") {
        return response({ revisions: [] });
      }
      if (path === "/revisions" && method === "POST") {
        return response({ detail: "validation failed" }, 400);
      }
      return response({ detail: "not found" }, 404);
    });
    vi.stubGlobal("fetch", mock);
    const { container, root } = await render(
      <SourceWorkbench component="activation" />,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await clickTestId(container, "experiment-toggle");
    await clickTestId(container, "save-revision-button");
    await act(async () => {
      (container.querySelector('[data-testid="confirm-save-revision"]') as HTMLButtonElement).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[data-testid="save-revision-error"]')?.textContent).toContain(
      "保存失败",
    );
    act(() => root.unmount());
  });

  it("renders revisions and labeled evaluations in detailed mode", async () => {
    const mock = vi.fn(async (input: string) => {
      const path = String(input).split("?")[0];
      if (path === "/revisions") {
        return response({ revisions: [revisionDetail()] });
      }
      if (path === "/evaluations") {
        const label = {
          schema_version: "human_label@1",
          label_id: LABEL_ID,
          evaluation_id: EVAL_ID,
          revision_id: REVISION_ID,
          run_id: RUN_ID,
          record_hash: "9".repeat(64),
          label: "no_optimization",
          label_display: "无优化",
          labeler: "负责人",
          reason: "无显著变化",
          created_at: "2026-12-20T10:02:00Z",
          visibility: "private",
        };
        return response({
          evaluations: [
            evaluation({
              label,
              latest_label: label,
              label_display: "无优化",
              label_status: "labeled",
              labels: [label],
            }),
          ],
        });
      }
      return response({ detail: "not found" }, 404);
    });
    vi.stubGlobal("fetch", mock);
    const { container, root } = await render(<RevisionsPanel />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const panel = container.querySelector('[data-testid="revisions-panel"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain("源码修订与评测");
    expect(panel?.textContent).toContain("无优化");
    expect(panel?.textContent).toContain("passed");
    expect(panel?.textContent).toContain("负责人");
    act(() => root.unmount());
  });
});
