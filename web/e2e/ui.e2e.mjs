import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const repoDir = path.resolve(webDir, "..");
const sourceDataDir = path.resolve(
  process.env.WG_E2E_DATA || path.join(repoDir, "tmp/stage9-runs/local-data"),
);
const dataDir = path.resolve(
  process.env.WG_E2E_WORK_DATA || path.join(repoDir, "tmp/stage16-e2e-data"),
);
const evidenceDir = path.resolve(
  process.env.WG_E2E_EVIDENCE ||
    path.join(repoDir, "tmp/stage14-evidence/browser"),
);
const publicDataDir = path.resolve(
  process.env.WG_E2E_PUBLIC_DATA ||
    path.join(repoDir, "tmp/stage6-runs/data"),
);
const diagDataDir = path.resolve(
  process.env.WG_E2E_DIAG_DATA ||
    path.join(repoDir, "tmp/stage8-runs/data"),
);
const baselineDir = path.join(here, "baselines");
const label = process.env.WG_E2E_LABEL || "";
const apiBase = "http://127.0.0.1:8000";
const uiBase = "http://127.0.0.1:5173";
const updateBaselines = process.env.WG_UPDATE_BASELINES === "1";
const skipRegression = process.env.WG_E2E_SKIP_REGRESSION === "1";

const screenshots = [];
const downloads = [];
const spawned = [];
let apiServer = null;
let uiServer = null;

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

function fail(message) {
  throw new Error(`E2E assertion failed: ${message}`);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function sha256(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function prefixed(name) {
  return label ? `${label}-${name}` : name;
}

async function waitForHttp(url, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // server is still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`timed out waiting for ${url}`);
}

async function isReachable(url) {
  try {
    const response = await fetch(url);
    return response.ok;
  } catch {
    return false;
  }
}

function spawnServer(command, args, options) {
  const child = spawn(command, args, {
    ...options,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.getOutput = () => output;
  spawned.push(child);
  return child;
}

async function stopServers() {
  for (const child of spawned.reverse()) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      try {
        child.kill("SIGTERM");
      } catch {
        // already exited
      }
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 400));
}

async function stopChild(child) {
  if (!child) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      // already exited
    }
  }
  const index = spawned.indexOf(child);
  if (index >= 0) spawned.splice(index, 1);
  await new Promise((resolve) => setTimeout(resolve, 500));
}

async function startApiForData(dir) {
  assert(existsSync(dir), `evidence data dir not found: ${dir}`);
  if (apiServer) {
    await stopChild(apiServer);
    apiServer = null;
  }
  apiServer = spawnServer(
    path.join(repoDir, ".venv/bin/warp-gauge"),
    ["serve", "--data", dir, "--host", "127.0.0.1", "--port", "8000"],
    { cwd: repoDir },
  );
  try {
    await waitForHttp(`${apiBase}/health`);
  } catch (error) {
    throw new Error(`${error.message}\nAPI output:\n${apiServer.getOutput()}`);
  }
}

async function ensureServers() {
  assert(existsSync(dataDir), `evidence data dir not found: ${dataDir}`);
  assert(
    existsSync(path.join(repoDir, ".venv/bin/warp-gauge")),
    "missing .venv/bin/warp-gauge; install [dev] first",
  );

  if (!(await isReachable(`${apiBase}/health`))) {
    await startApiForData(dataDir);
  }

  if (!(await isReachable(uiBase))) {
    uiServer = spawnServer(
      "npm",
      ["run", "dev", "--", "--host", "127.0.0.1", "--port", "5173", "--strictPort"],
      { cwd: webDir },
    );
    try {
      await waitForHttp(uiBase);
    } catch (error) {
      throw new Error(`${error.message}\nVite output:\n${uiServer.getOutput()}`);
    }
  }
  return { api: apiServer, ui: uiServer };
}

function findChromium() {
  if (process.env.WG_CHROMIUM_PATH) return process.env.WG_CHROMIUM_PATH;
  const cache = path.join(os.homedir(), ".cache/ms-playwright");
  if (!existsSync(cache)) return null;
  const candidates = readdirSync(cache)
    .filter((entry) => entry.startsWith("chromium-"))
    .sort()
    .reverse();
  for (const entry of candidates) {
    for (const relative of [
      "chrome-linux64/chrome",
      "chrome-linux/chrome",
      "chrome-linux/headless_shell",
    ]) {
      const candidate = path.join(cache, entry, relative);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function browserLaunchOptions() {
  const options = {
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  };
  const executablePath = findChromium();
  if (executablePath) options.executablePath = executablePath;
  const libs =
    process.env.WG_BROWSER_LIBS ||
    (existsSync("/tmp/fm-libs/root/usr/lib/x86_64-linux-gnu")
      ? "/tmp/fm-libs/root/usr/lib/x86_64-linux-gnu"
      : null);
  if (libs) {
    options.env = {
      ...process.env,
      LD_LIBRARY_PATH: [libs, process.env.LD_LIBRARY_PATH]
        .filter(Boolean)
        .join(":"),
    };
  }
  return options;
}

async function capture(page, name, options) {
  const filePath = path.join(evidenceDir, "screenshots", prefixed(name));
  await page.screenshot({ path: filePath, ...options });
  screenshots.push(filePath);
  return filePath;
}

async function waitForSettled(page) {
  await page.waitForFunction(
    () =>
      !document.querySelector(".loading-state") &&
      !document.querySelector('[aria-busy="true"]'),
    undefined,
    { timeout: 10000 },
  );
  await page.waitForTimeout(120);
}

async function saveDownload(download, name) {
  const filePath = path.join(evidenceDir, "downloads", prefixed(name));
  ensureDir(path.dirname(filePath));
  await download.saveAs(filePath);
  downloads.push(filePath);
  return filePath;
}

async function clickThemeUntil(page, target) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const current = await page.evaluate(() => document.documentElement.dataset.theme || "auto");
    if (current === target) return;
    await page.getByTestId("theme-toggle").click();
  }
  const current = await page.evaluate(() => document.documentElement.dataset.theme || "auto");
  assert(current === target, `theme did not reach ${target} (got ${current})`);
}

async function runMainFlow(browser) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  let expectNotFound = false;
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (expectNotFound && message.text().includes("404")) return;
    const location = message.location();
    if (location?.url?.includes("favicon.ico")) return;
    consoleErrors.push(
      `${message.text()}${location?.url ? ` @ ${location.url}` : ""}`,
    );
  });
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  await page.goto(`${uiBase}/?mode=detailed`, { waitUntil: "networkidle" });
  await page.getByTestId("coverage-panel").waitFor();
  await page.waitForFunction(
    () => {
      const summary = document.querySelector('[data-testid="coverage-summary"]');
      return summary && /\d+\s*\/\s*\d+/.test(summary.textContent || "");
    },
    undefined,
    { timeout: 15000 },
  );

  assert(
    (await page.getByTestId("coverage-panel").isVisible()),
    "coverage panel is not visible",
  );
  const coverageSummary = await page.getByTestId("coverage-summary").textContent();
  assert(/[1-9]\d*\s*\/\s*\d+/.test(coverageSummary || ""), "no covered components in evidence data");

  await page.getByTestId("chart-pareto").waitFor({ timeout: 15000 });

  const desktopFirstScreen = await page.evaluate(() => {
    const rect = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, height: box.height };
    };
    return {
      select: rect('[data-testid="component-select"]'),
      summary: rect('[data-testid="summary-cards"]'),
      charts: rect("#charts"),
      chartCard: rect("#charts .chart-card"),
    };
  });
  assert(desktopFirstScreen.select && desktopFirstScreen.select.top < 1000, "component select not visible on desktop first screen");
  assert(desktopFirstScreen.summary && desktopFirstScreen.summary.top < 1000, "key KPI not visible on desktop first screen");
  assert(desktopFirstScreen.charts && desktopFirstScreen.charts.top < 1000, "data entry not visible on desktop first screen");
  assert(desktopFirstScreen.chartCard && desktopFirstScreen.chartCard.top < 1000, "chart card not visible on desktop first screen");

  const initialComponent = await page.getByTestId("component-select").inputValue();
  const otherCoverageChip = page.locator(".coverage-chip:not(.selected)").first();
  assert((await otherCoverageChip.count()) > 0, "no alternate coverage chip to switch component");
  await otherCoverageChip.click();
  await page.waitForFunction(
    (initial) => {
      const select = document.querySelector('[data-testid="component-select"]');
      const feedback = document.querySelector('[data-testid="component-feedback"]');
      const loading = document.querySelector('[data-testid="charts-loading"]');
      return (
        select && select.value !== initial && feedback && (feedback.textContent || "").includes("已切换至") && !loading
      );
    },
    initialComponent,
    { timeout: 10000 },
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByTestId("component-select").selectOption(initialComponent);
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="charts-loading"]'),
    undefined,
    { timeout: 10000 },
  );

  const candidateCount = await page.getByTestId("candidate-entry").count();
  const buildCount = await page.getByTestId("build-entry").count();
  if (!label) {
    assert(candidateCount > 0, "expected real candidate entries");
    assert(buildCount > 0, "expected real build entries");
  }

  // Build metadata + read-only log view/download
  let buildId = "";
  let logText = "";
  if (candidateCount > 0 && buildCount > 0) {
    const toggle = page.locator('[data-testid^="build-log-toggle-"]').first();
    const toggleTestId = await toggle.getAttribute("data-testid");
    buildId = (toggleTestId || "").replace("build-log-toggle-", "");
    assert(buildId.length === 64, "expected a full build id in build log toggle");
    await toggle.click();
    const log = page.getByTestId("build-log");
    await log.waitFor({ timeout: 10000 });
    logText = (await log.textContent()) || "";
    assert(logText.length > 0, "build log is empty");
    assert(/nvcc|build/i.test(logText), "build log does not look like a real build log");
    writeFileSync(
      path.join(evidenceDir, prefixed("build-log-sample.txt")),
      logText,
      "utf-8",
    );

    expectNotFound = true;
    const privateLogStatus = await page.evaluate(async (id) => {
      const response = await fetch(`/builds/${id}/log`);
      return response.status;
    }, buildId);
    expectNotFound = false;
    assert(privateLogStatus === 404, `private build log without include_private returned ${privateLogStatus}`);
    const privateLogAllowed = await page.evaluate(async (id) => {
      const response = await fetch(`/builds/${id}/log?include_private=true`);
      const payload = await response.json();
      return { status: response.status, available: payload.available };
    }, buildId);
    assert(privateLogAllowed.status === 200 && privateLogAllowed.available, "private build log not readable with include_private");

    const logDownloadPromise = page.waitForEvent("download");
    await page.getByTestId(`build-log-download-${buildId}`).click();
    const logDownload = await logDownloadPromise;
    assert(
      (logDownload.suggestedFilename() || "").endsWith(".log"),
      "build log download filename is not .log",
    );
    const logFile = await saveDownload(logDownload, "build.log");
    assert(readFileSync(logFile, "utf-8").length > 0, "downloaded build log is empty");
  }

  // Public HTML report export
  const reportPromise = page.waitForEvent("download");
  await page.getByTestId("export-report").click();
  const reportDownload = await reportPromise;
  assert(
    (reportDownload.suggestedFilename() || "").endsWith(".html"),
    "report download filename is not .html",
  );
  const reportFile = await saveDownload(reportDownload, "public-report.html");
  const reportHtml = readFileSync(reportFile, "utf-8");
  assert(
    reportHtml.includes("公开导出（已过滤 private / closed）"),
    "public report missing public-only statement",
  );
  assert(reportHtml.includes("当前组件测量摘要"), "public report missing measurement summary section");
  assert(
    reportHtml.includes("暂无公开记录") || /[0-9]+\.[0-9]+ ms/.test(reportHtml),
    "public report missing measured values or honest public empty state",
  );
  if (buildId) {
    assert(!reportHtml.includes(buildId), "public report leaked private build id");
    assert(
      !reportHtml.includes(logText.slice(0, 24)),
      "public report leaked build log content",
    );
  }

  // All-private local data must block empty SVG export instead of downloading axes-only graph
  const svgExport = page.getByTestId("export-svg").first();
  assert((await svgExport.count()) > 0, "expected at least one SVG export button");
  await svgExport.click();
  const exportBlocked = page.getByTestId("export-blocked");
  await exportBlocked.waitFor({ timeout: 5000 });
  const blockedText = (await exportBlocked.textContent()) || "";
  assert(
    blockedText.includes("private / closed") && blockedText.includes("阻止"),
    `unexpected export-blocked notice: ${blockedText}`,
  );
  assert(await svgExport.isDisabled(), "export-svg button should be disabled after blocking empty export");
  writeFileSync(
    path.join(evidenceDir, prefixed("export-blocked.txt")),
    blockedText,
    "utf-8",
  );

  // Rule guidance -> retest chart links
  assert(
    (await page.getByTestId("rule-guide-panel").isVisible()),
    "rule guide panel is not visible",
  );
  const guideDoc = page.getByTestId("rule-doc-launch_overhead");
  assert(!(await guideDoc.getAttribute("open")), "rule guide should be collapsed by default");
  await guideDoc.locator("summary").click();
  await page.waitForTimeout(100);
  assert((await guideDoc.getAttribute("open")) !== null, "rule guide did not open on summary click");
  assert(
    (await page.locator('[data-testid^="rule-doc-"][open]').count()) === 1,
    "rule guide should be a single-open accordion",
  );
  const retestLinks = page.getByTestId("retest-links-doc-launch_overhead");
  assert(await retestLinks.isVisible(), "retest chart links are not visible");
  assert(
    (await retestLinks.locator('a[href="#chart-comparison"]').count()) > 0,
    "missing comparison retest link",
  );
  const diagnosisCount = await page.getByTestId("diagnosis-entry").count();
  if (diagnosisCount > 0) {
    const firstDiagnosis = page.getByTestId("diagnosis-entry").first();
    if ((await firstDiagnosis.locator("summary").count()) > 0) {
      await firstDiagnosis.locator("summary").first().click();
      await page.waitForTimeout(80);
    }
    const hitGuidance = page.locator('[data-testid^="rule-guidance-"]').first();
    if ((await hitGuidance.count()) > 0) {
      assert(await hitGuidance.isVisible(), "matched rule guidance is not visible");
      assert(
        (await hitGuidance.locator('a[href^="#chart-"]').count()) > 0,
        "matched rule guidance lacks retest chart links",
      );
    }
  }

  assert(
    (await page.locator('[data-testid^="chart-table-"]').count()) > 0,
    "chart data tables / accessible alternatives are missing",
  );

  // Chart point drilldown (Pareto)
  const paretoPoint = page.locator('[data-testid="chart-pareto"] svg [role="button"]').first();
  if (!label) {
    assert((await paretoPoint.count()) > 0, "expected a real Pareto point");
  }
  if ((await paretoPoint.count()) > 0) {
    await paretoPoint.click();
    const selection = page.getByTestId("pareto-selection");
    await selection.waitFor();
    assert((await selection.textContent())?.includes("来源记录"), "Pareto detail lacks source records");
    assert(
      (await selection.locator('a[href="#rule-guide-panel"]').count()) > 0,
      "Pareto detail lacks rule guide link",
    );
  }

  // Reset transient interaction state for default-state visual baselines
  await page.reload({ waitUntil: "networkidle" });
  await page.getByTestId("chart-pareto").waitFor({ timeout: 15000 });
  await waitForSettled(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(120);

  // Theme + desktop screenshots
  await clickThemeUntil(page, "light");
  await capture(page, "desktop-light-top.png", { fullPage: false });
  const chartsPanel = page.locator("#charts");
  if ((await chartsPanel.count()) > 0) {
    await chartsPanel.screenshot({
      path: path.join(evidenceDir, "screenshots", prefixed("desktop-light-charts.png")),
    });
    screenshots.push(
      path.join(evidenceDir, "screenshots", prefixed("desktop-light-charts.png")),
    );
  }
  const candidatesPanel = page.locator("#candidates");
  await page.evaluate(() => document.querySelector("#candidates")?.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(120);
  assert(
    (await page.locator('.sticky-nav a[aria-current="location"]').getAttribute("href")) === "#candidates",
    "sticky nav does not mark candidates as current section",
  );
  await capture(page, "desktop-light-candidates.png", { fullPage: false });
  const diagnosisPanel = page.locator("#diagnosis");
  if ((await diagnosisPanel.count()) > 0) {
    await page.evaluate(() => document.querySelector("#diagnosis")?.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(120);
    assert(
      (await page.locator('.sticky-nav a[aria-current="location"]').getAttribute("href")) === "#diagnosis",
      "sticky nav does not mark diagnosis as current section",
    );
    await capture(page, "desktop-light-diagnosis.png", { fullPage: false });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await clickThemeUntil(page, "dark");
  await capture(page, "desktop-dark-top.png", { fullPage: false });
  await page.evaluate(() => document.querySelector("#charts")?.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(120);
  await capture(page, "desktop-dark-charts.png", { fullPage: false });
  await page.evaluate(() => window.scrollTo(0, 0));
  await clickThemeUntil(page, "light");

  const desktopOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  assert(!desktopOverflow, "desktop layout has horizontal overflow");

  // Mobile responsiveness
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  await page.evaluate(() => window.scrollTo(0, 0));
  const mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  assert(!mobileOverflow, "mobile layout has horizontal overflow");
  const mobileFirstScreen = await page.evaluate(() => {
    const rect = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom };
    };
    return {
      select: rect('[data-testid="component-select"]'),
      summary: rect('[data-testid="summary-cards"]'),
      charts: rect("#charts"),
      chartCard: rect("#charts .chart-card"),
    };
  });
  assert(mobileFirstScreen.select && mobileFirstScreen.select.top < 844, "component select not visible on mobile first screen");
  assert(mobileFirstScreen.summary && mobileFirstScreen.summary.top < 844, "key KPI not visible on mobile first screen");
  assert(mobileFirstScreen.charts && mobileFirstScreen.charts.top < 844, "data entry not visible on mobile first screen");
  await capture(page, "mobile-light-top.png", { fullPage: false });
  await clickThemeUntil(page, "dark");
  await capture(page, "mobile-dark-top.png", { fullPage: false });
  await clickThemeUntil(page, "light");
  await page.evaluate(() => document.querySelector("#charts")?.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(150);
  const mobileChartsOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  assert(!mobileChartsOverflow, "mobile charts view has horizontal overflow");
  await capture(page, "mobile-light-charts.png", { fullPage: false });
  await page.evaluate(() => document.querySelector("#chart-heatmap")?.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(120);
  const mobileHeatmapOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  assert(!mobileHeatmapOverflow, "mobile heatmap view has horizontal overflow");
  await capture(page, "mobile-light-heatmap.png", { fullPage: false });
  await clickThemeUntil(page, "dark");
  await page.evaluate(() => document.querySelector("#charts")?.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(150);
  await capture(page, "mobile-dark-charts.png", { fullPage: false });
  await clickThemeUntil(page, "light");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.setViewportSize({ width: 1440, height: 1000 });

  assert(consoleErrors.length === 0, `console errors: ${consoleErrors.join(" | ")}`);
  assert(pageErrors.length === 0, `page errors: ${pageErrors.join(" | ")}`);
  await context.close();
}

async function runStateFlow(browser) {
  for (const mode of ["empty", "error", "failure", "partial"]) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      reducedMotion: "reduce",
    });
    await context.route(
      /\/(runs|views|charts|diagnosis|candidates|builds|coverage|environment|sources)(\?|$)/,
      async (route) => {
        const url = route.request().url();
        if (mode === "error" && url.includes("/runs")) {
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ detail: "synthetic e2e error state" }),
          });
          return;
        }
        if (mode === "partial" && (url.includes("/candidates") || url.includes("/diagnosis"))) {
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ detail: "synthetic partial failure" }),
          });
          return;
        }
        if (mode === "failure" || mode === "partial") {
          const hash = "a".repeat(64);
          const chart = {
            schema_version: "chart_spec@1",
            chart_id: hash,
            chart_type: "pareto",
            question: "在正确性达标的前提下，哪个实现更快？",
            title: "速度 × 正确性 Pareto（fp32）",
            component: "attention",
            metric: { name: "latency_ms", unit: "ms", direction: "lower_is_better" },
            status: "available",
            reason: null,
            watermark: {
              environment: "fixture",
              env_id: hash,
              protocol_ids: [hash],
              dtypes: ["fp32"],
              shape_ids: ["mha_base"],
              session_count: 1,
              date_count: 1,
              visibility: "local",
            },
            data: { dtype: "fp32", points: [], failure_rates: {} },
            failure_points: [
              {
                run_id: "run-failed",
                record_hash: "c".repeat(64),
                impl_id: "c".repeat(64),
                adapter_version: "sdpa@1",
                status: "failed",
                error_summary: { stage: "measure", code: "oom", message: "out of memory" },
                visibility: "public",
              },
            ],
            source_record_hashes: [],
          };
          const payload = url.includes("/runs")
            ? {
                runs: [
                  {
                    run_id: "run-failed",
                    record_hash: "c".repeat(64),
                    impl_id: "c".repeat(64),
                    adapter_version: "sdpa@1",
                    run_class: "timing",
                    status: "failed",
                    started_at: "2026-12-16T00:00:00Z",
                    dtype: "fp32",
                    shape_id: "mha_base",
                    component: "attention",
                    error_summary: { stage: "measure", code: "oom", message: "out of memory" },
                    visibility: "public",
                  },
                ],
              }
            : url.includes("/charts")
              ? { charts: [chart] }
              : url.includes("/views")
                ? { views: [] }
                : url.includes("/diagnosis")
                  ? { diagnoses: [] }
                  : url.includes("/candidates")
                    ? { candidates: [] }
                    : url.includes("/builds")
                      ? { builds: [] }
                      : url.includes("/coverage")
                        ? {
                            component_count: 1,
                            covered_count: 0,
                            impl_count: 1,
                            components: [],
                          }
                        : null;
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(payload),
          });
          return;
        }
        const payload = url.includes("/charts")
          ? { charts: [] }
          : url.includes("/candidates")
            ? { candidates: [] }
            : url.includes("/builds")
              ? { builds: [] }
              : url.includes("/diagnosis")
                ? { diagnoses: [] }
                : url.includes("/views")
                  ? { views: [] }
                  : url.includes("/coverage")
                    ? { component_count: 0, covered_count: 0, impl_count: 0, components: [] }
                    : url.includes("/environment")
                      ? null
                      : { runs: [] };
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(payload),
        });
      },
    );
    const page = await context.newPage();
    await page.goto(`${uiBase}/?mode=detailed`, { waitUntil: "networkidle" });
    if (mode === "empty") {
      await page.getByTestId("app-empty").waitFor();
      assert(
        (await page.getByTestId("app-empty").textContent())?.includes("暂无运行记录"),
        "empty state message missing",
      );
    } else if (mode === "error") {
      await page.getByTestId("app-error").waitFor();
      assert(
        (await page.getByTestId("app-error").textContent())?.includes("读取失败"),
        "error state message missing",
      );
    } else if (mode === "partial") {
      const candidatesError = page.getByTestId("candidates-error");
      await candidatesError.waitFor();
      assert(
        (await candidatesError.textContent())?.includes("读取候选记录失败"),
        "partial failure candidates error missing",
      );
      assert(
        (await page.getByTestId("retry-candidates").count()) > 0,
        "partial failure candidates retry button missing",
      );
      await page.getByTestId("diagnosis-error").waitFor();
      await page.getByTestId("failure-points").waitFor();
      assert(
        (await page.getByTestId("candidates-empty").count()) === 0,
        "partial failure must not silently render empty state",
      );
    } else {
      const failurePoints = page.getByTestId("failure-points");
      await failurePoints.waitFor();
      assert(
        (await failurePoints.textContent())?.includes("out of memory"),
        "failure point error message missing",
      );
      await page.getByTestId("failure-select-run-failed").click();
      await page.getByTestId("diagnosis-filter").waitFor();
      assert(
        (await page.getByTestId("diagnosis-filter").textContent())?.includes("run-failed"),
        "failure point did not drill into diagnosis filter",
      );
    }
    await waitForSettled(page);
    await capture(page, `${mode}-state.png`, { fullPage: false });
    await context.close();
  }
}

async function runDiagnosisFlow(browser) {
  assert(existsSync(diagDataDir), `diagnosis evidence data dir not found: ${diagDataDir}`);
  await startApiForData(diagDataDir);
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.goto(`${uiBase}/?mode=detailed`, { waitUntil: "networkidle" });
  await page.getByTestId("diagnosis-entry").first().waitFor({ timeout: 15000 });
  assert((await page.getByTestId("diagnosis-entry").count()) > 0, "expected real diagnosis entries");
  assert(
    (await page.locator('[data-testid^="rule-doc-"][open]').count()) === 0,
    "rule guide docs should be collapsed by default",
  );
  const firstDiag = page.getByTestId("diagnosis-entry").first();
  assert(
    (await firstDiag.getAttribute("open")) === null,
    "diagnosis entries should be collapsed by default",
  );
  await firstDiag.locator("summary").first().click();
  await page.waitForTimeout(100);
  assert(
    (await firstDiag.getAttribute("open")) !== null,
    "diagnosis entry did not open on summary click",
  );
  const matchedGuidance = page.locator('[data-testid^="rule-guidance-"]').first();
  assert(await matchedGuidance.isVisible(), "matched rule guidance is not visible");
  const firstGuide = page.locator('[data-testid^="rule-doc-"]').first();
  await firstGuide.locator("summary").click();
  await page.waitForTimeout(120);
  assert(
    (await page.locator('[data-testid^="rule-doc-"][open]').count()) === 1,
    "rule guide is not a single-open accordion",
  );
  await page.evaluate(() => document.querySelector("#diagnosis")?.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(150);
  await capture(page, "diagnosis-matched-light.png", { fullPage: false });
  await context.close();
}

async function runPublicReportFlow(browser) {
  assert(existsSync(publicDataDir), `public report data dir not found: ${publicDataDir}`);
  await startApiForData(publicDataDir);
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    acceptDownloads: true,
  });
  const page = await context.newPage();
  await page.goto(`${uiBase}/?mode=detailed`, { waitUntil: "networkidle" });
  await page.waitForFunction(
    () => {
      const chart = document.querySelector('[data-testid="chart-pareto"]');
      return chart && chart.getAttribute("data-chart-status") === "available";
    },
    undefined,
    { timeout: 15000 },
  );
  const publicRuns = await page.evaluate(async () => {
    const response = await fetch("/runs");
    return (await response.json()).runs;
  });
  const allRuns = await page.evaluate(async () => {
    const response = await fetch("/runs?include_private=true");
    return (await response.json()).runs;
  });
  assert(publicRuns.length > 0, "public evidence data has no public runs");
  const publicRunIds = new Set(publicRuns.map((item) => item.run_id));
  const privateRuns = allRuns.filter((item) => !publicRunIds.has(item.run_id));
  assert(privateRuns.length > 0, "public evidence data has no private runs to verify filtering");

  const pageSvgStyle = await page.evaluate(() => {
    const axis = document.querySelector("#charts .axis-line");
    const tick = document.querySelector("#charts .tick");
    const point = document.querySelector("#charts .point-good");
    return {
      axis: axis ? getComputedStyle(axis).stroke : null,
      tick: tick ? getComputedStyle(tick).fill : null,
      point: point ? getComputedStyle(point).fill : null,
    };
  });

  const reportPromise = page.waitForEvent("download");
  await page.getByTestId("export-report").click();
  const reportDownload = await reportPromise;
  const reportFile = await saveDownload(reportDownload, "public-report-measured.html");
  const reportHtml = readFileSync(reportFile, "utf-8");
  assert(reportHtml.includes("当前组件测量摘要"), "measured report missing views summary");
  assert(
    reportHtml.includes("当前为本地私有数据"),
    "measured report missing local-private filtered notice",
  );
  assert(/[0-9]+\.[0-9]+ ms/.test(reportHtml), "measured report has no median latency value");
  assert(reportHtml.includes("<svg viewBox"), "measured report has no inline chart SVG");
  assert(reportHtml.includes(publicRuns[0].run_id), "measured report missing public run id");
  assert(reportHtml.includes("公开导出（已过滤 private / closed）"), "measured report missing public-only statement");
  for (const privateRun of privateRuns) {
    assert(!reportHtml.includes(privateRun.run_id), "measured report leaked private run_id");
    assert(!reportHtml.includes(privateRun.record_hash), "measured report leaked private record_hash");
  }
  const reportPage = await context.newPage();
  await reportPage.goto(`file://${reportFile}`);
  const renderedReport = await reportPage.evaluate(() => ({
    svgCount: document.querySelectorAll("svg").length,
    text: document.body.textContent || "",
  }));
  assert(renderedReport.svgCount > 0, "rendered public report has no inline SVG chart");
  assert(/[0-9]+\.[0-9]+ ms/.test(renderedReport.text), "rendered public report has no measurement value");
  await reportPage.close();

  const svgPromise = page.waitForEvent("download");
  await page.getByTestId("export-svg").first().click();
  const svgDownload = await svgPromise;
  const svgFile = await saveDownload(svgDownload, "chart-public-measured.svg");
  const svgText = readFileSync(svgFile, "utf-8");
  assert(svgText.includes("<style"), "measured SVG missing embedded style");
  assert(!svgText.includes("var(--"), "measured SVG depends on CSS variables");
  assert(svgText.includes("point-good"), "measured SVG missing public points");
  for (const privateRun of privateRuns) {
    assert(!svgText.includes(privateRun.run_id), "measured SVG leaked private run_id");
  }
  const svgPage = await context.newPage();
  await svgPage.goto(`file://${svgFile}`);
  const standaloneStyle = await svgPage.evaluate(() => {
    const axis = document.querySelector(".axis-line");
    const tick = document.querySelector(".tick");
    const point = document.querySelector(".point-good");
    return {
      axis: axis ? getComputedStyle(axis).stroke : null,
      tick: tick ? getComputedStyle(tick).fill : null,
      point: point ? getComputedStyle(point).fill : null,
    };
  });
  assert(
    standaloneStyle.point && pageSvgStyle.point && standaloneStyle.point === pageSvgStyle.point,
    `standalone public SVG point style mismatch (${standaloneStyle.point} vs ${pageSvgStyle.point})`,
  );
  assert(
    standaloneStyle.axis && pageSvgStyle.axis && standaloneStyle.axis === pageSvgStyle.axis,
    `standalone public SVG axis style mismatch (${standaloneStyle.axis} vs ${pageSvgStyle.axis})`,
  );
  await svgPage.close();
  await context.close();
}

async function runSimpleFlow(browser) {
  await startApiForData(dataDir);
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (message.location()?.url?.includes("favicon.ico")) return;
    consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  // Fresh context without URL mode / localStorage defaults to simple mode.
  await page.goto(uiBase, { waitUntil: "networkidle" });
  await page.getByTestId("simple-shell").waitFor({ timeout: 15000 });
  await page.getByTestId("simple-dashboard").waitFor({ timeout: 15000 });
  assert(
    (await page.getByTestId("source-workbench").count()) === 0,
    "simple mode must start with the chart workspace only",
  );
  assert(
    (await page.getByTestId("simple-workspace-charts").getAttribute("aria-selected")) === "true",
    "chart workspace must be selected by default",
  );
  await page.getByTestId("chart-pareto").waitFor({ timeout: 15000 });
  assert(
    (await page.getByTestId("mode-simple").getAttribute("aria-pressed")) === "true",
    "simple mode is not the default",
  );
  for (const hidden of [
    "export-report",
    "summary-cards",
    "app-watermark",
    "app-environment",
    "export-svg",
    "chart-watermark",
    "chart-watermark-details",
  ]) {
    assert(
      (await page.getByTestId(hidden).count()) === 0,
      `simple mode must hide ${hidden}`,
    );
  }
  assert(
    (await page.locator(".sticky-nav").count()) === 0,
    "simple mode must hide sticky navigation",
  );
  assert(
    (await page.locator('.hero-actions [data-testid="export-report"]').count()) === 0,
    "simple header must not contain export-report",
  );
  assert(
    (await page.locator("#coverage").count()) === 0 &&
      (await page.locator("#candidates").count()) === 0 &&
      (await page.locator("#runs").count()) === 0,
    "simple mode must not render detailed panels",
  );

  // Local CUDA source draft editing stays browser-local and resets cleanly.
  await page.getByTestId("simple-workspace-source").click();
  await page.getByTestId("source-workbench").waitFor({ timeout: 15000 });
  const implSelect = page.getByTestId("source-impl-select");
  await implSelect.selectOption({ label: "local-cuda-example-silu" });
  await page.getByTestId("source-editor").waitFor({ timeout: 10000 });
  const editor = page.getByTestId("source-editor");
  const baselineText = await editor.inputValue();
  assert(baselineText.includes("silu_entry"), "local CUDA source did not load real source");
  await page.getByTestId("source-highlight").waitFor({ timeout: 10000 });
  assert(
    (await page.locator('[data-testid="source-highlight"] .tok-keyword').count()) > 0,
    "source editor syntax highlighting did not render tokens",
  );
  const editorMetrics = await page.evaluate(() => {
    const editor = document.querySelector('[data-testid="source-editor"]');
    const highlight = document.querySelector('[data-testid="source-highlight"]');
    if (!editor || !highlight) return null;
    const pick = (node) => {
      const style = getComputedStyle(node);
      return [
        style.fontFamily,
        style.fontSize,
        style.lineHeight,
        style.letterSpacing,
        style.paddingTop,
        style.paddingLeft,
      ].join("|");
    };
    return { editor: pick(editor), highlight: pick(highlight) };
  });
  assert(
    editorMetrics && editorMetrics.editor === editorMetrics.highlight,
    `editor overlay metrics mismatch: ${JSON.stringify(editorMetrics)}`,
  );
  const draftText = `// stage15 e2e browser draft\n${baselineText}`;
  await editor.fill(draftText);
  await page.getByTestId("source-draft-dirty").waitFor();
  assert(
    ((await page.getByTestId("source-draft-dirty").textContent()) || "").includes("差异"),
    "draft dirty notice missing",
  );
  const draftKeys = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith("wg-source-draft:v1:")),
  );
  assert(draftKeys.length === 1, `expected one browser draft key, got ${draftKeys.length}`);
  // Refresh keeps the browser draft and never writes source files.
  await page.reload({ waitUntil: "networkidle" });
  await page.getByTestId("simple-workspace-source").click();
  await page.getByTestId("source-workbench").waitFor({ timeout: 15000 });
  await page.getByTestId("source-impl-select").selectOption({ label: "local-cuda-example-silu" });
  await page.getByTestId("source-editor").waitFor({ timeout: 10000 });
  assert(
    (await page.getByTestId("source-editor").inputValue()).includes("stage15 e2e browser draft"),
    "browser draft did not survive refresh",
  );
  assert(
    !readFileSync(path.join(repoDir, "examples/local_cuda/silu.cu"), "utf-8").includes(
      "stage15 e2e browser draft",
    ),
    "browser draft leaked into repository source",
  );
  await page.getByTestId("source-reset").click();
  await page.getByTestId("source-draft-dirty").waitFor();
  assert(
    ((await page.getByTestId("source-draft-dirty").textContent()) || "").includes("一致"),
    "reset did not clear draft",
  );
  const keysAfterReset = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith("wg-source-draft:v1:")),
  );
  assert(keysAfterReset.length === 0, "reset did not remove browser draft key");

  // Builtin source is read-only; select implementation if present.
  const implLabels = await implSelect.locator("option").allTextContents();
  const readOnlyLabel = implLabels.find((label) => label.includes("triton-silu"));
  if (readOnlyLabel) {
    await implSelect.selectOption({ label: readOnlyLabel });
    await page.getByTestId("source-viewer").waitFor({ timeout: 10000 });
    assert(
      (await page.getByTestId("source-editor").count()) === 0,
      "builtin source must not be editable",
    );
  }

  // Single chart type switch keeps one chart visible.
  await page.getByTestId("simple-workspace-charts").click();
  await page.getByTestId("simple-dashboard").waitFor({ timeout: 15000 });
  const chartTypeSelect = page.getByTestId("simple-chart-type-select");
  const chartTypeOptions = await chartTypeSelect
    .locator("option")
    .evaluateAll((options) => options.map((option) => option.value));
  assert(
    !chartTypeOptions.includes("lineage"),
    "simple chart selector must not include lineage",
  );
  await chartTypeSelect.selectOption("heatmap");
  await page.getByTestId("chart-heatmap").waitFor({ timeout: 10000 });
  assert(
    (await page.getByTestId("chart-pareto").count()) === 0,
    "simple mode must show only one chart type at a time",
  );
  await chartTypeSelect.selectOption("comparison");
  await page.getByTestId("chart-comparison").waitFor({ timeout: 10000 });
  assert(
    (await page.getByTestId("chart-heatmap").count()) === 0,
    "previous chart type still visible after switch",
  );
  const comparisonBar = page
    .locator('[data-testid="chart-comparison"] svg .selectable .bar')
    .first();
  if ((await comparisonBar.count()) > 0) {
    await comparisonBar.click();
    await page.getByTestId("comparison-selection").waitFor({ timeout: 10000 });
    assert(
      (await page.locator(".comparison-row-highlight").count()) === 1,
      "comparison selected row highlight missing",
    );
    assert(
      (await page.locator('[data-testid="comparison-selection"] .chip-link').count()) === 0,
      "simple selection must not show dead detailed links",
    );
    assert(
      !((await page.getByTestId("comparison-selection").textContent()) || "").includes("可见性"),
      "simple selection should omit verbose manifest/visibility rows",
    );
    const selectedBarStroke = await page.evaluate(() => {
      const bar = document.querySelector(
        '[data-testid="chart-comparison"] svg .selectable.selected .bar',
      );
      return bar ? getComputedStyle(bar).strokeWidth : null;
    });
    assert(selectedBarStroke && selectedBarStroke !== "0px", "selected bar border missing");
  }
  // Return to default Pareto for default-state simple baselines.
  await chartTypeSelect.selectOption("pareto");
  await page.getByTestId("chart-pareto").waitFor({ timeout: 10000 });

  // Default light/dark desktop simple screenshots.
  await page.evaluate(() => window.scrollTo(0, 0));
  await clickThemeUntil(page, "light");
  await capture(page, "simple-desktop-light.png", { fullPage: false });
  await clickThemeUntil(page, "dark");
  await capture(page, "simple-desktop-dark.png", { fullPage: false });
  await clickThemeUntil(page, "light");

  // Jump to detailed keeps component/dtype/chart anchor and mode persistence.
  await page.getByTestId("open-detailed").click();
  await page.getByTestId("export-report").waitFor({ timeout: 10000 });
  await page.waitForTimeout(200);
  assert(
    (await page.evaluate(() => window.location.search)).includes("mode=detailed"),
    "open detailed did not set URL mode=detailed",
  );
  assert(
    (await page.evaluate(() => localStorage.getItem("wg-view-mode"))) === "detailed",
    "open detailed did not persist mode",
  );
  assert(
    (await page.locator('.hero-actions [data-testid="export-report"]').count()) === 0,
    "detailed header must not contain export-report after moving it",
  );
  assert(
    (await page.locator('#charts [data-testid="export-report"]').count()) === 1,
    "export-report should live in the detailed charts section",
  );
  const detailHash = await page.evaluate(() => window.location.hash || "");
  const detailScroll = await page.evaluate(() => {
    const anchor = document.getElementById("chart-pareto");
    if (!anchor) return null;
    const box = anchor.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom };
  });
  assert(detailScroll, "detailed mode missing chart-pareto anchor");
  assert(detailScroll.bottom > 0, "detailed chart anchor is not reachable");
  assert(
    detailHash === "" || detailHash === "#main-content",
    `unexpected hash after detailed jump: ${detailHash}`,
  );
  // Switch back to simple with header toggle.
  await page.getByTestId("mode-simple").click();
  await page.getByTestId("simple-shell").waitFor({ timeout: 10000 });
  assert(
    (await page.evaluate(() => localStorage.getItem("wg-view-mode"))) === "simple",
    "mode toggle did not persist simple mode",
  );

  // Mobile stacked layout without horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("simple-dashboard").waitFor({ timeout: 10000 });
  await waitForSettled(page);
  await page.waitForTimeout(300);
  await page.evaluate(() => window.scrollTo(0, 0));
  const mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  assert(!mobileOverflow, "simple mobile layout has horizontal overflow");
  const activePanels = await page
    .locator('[data-testid="source-workbench"], [data-testid="simple-dashboard"]')
    .count();
  assert(
    activePanels === 1,
    `simple workspace must show exactly one full-width panel, got ${activePanels}`,
  );
  await page.waitForTimeout(250);
  await capture(page, "simple-mobile-light.png", { fullPage: true });
  await clickThemeUntil(page, "dark");
  await page.waitForTimeout(350);
  await capture(page, "simple-mobile-dark.png", { fullPage: true });
  await clickThemeUntil(page, "light");

  assert(consoleErrors.length === 0, `simple console errors: ${consoleErrors.join(" | ")}`);
  assert(pageErrors.length === 0, `simple page errors: ${pageErrors.join(" | ")}`);
  await context.close();
}


function prepareWorkData() {
  assert(existsSync(sourceDataDir), `source evidence data dir not found: ${sourceDataDir}`);
  if (process.env.WG_E2E_KEEP_WORK_DATA === "1" && existsSync(dataDir)) return;
  rmSync(dataDir, { recursive: true, force: true });
  cpSync(sourceDataDir, dataDir, { recursive: true });
}

async function runStage16Flow(browser) {
  await startApiForData(dataDir);
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (message.location()?.url?.includes("favicon.ico")) return;
    consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  const expectRealBuild = process.env.WG_E2E_EXPECT_REAL_BUILD === "1";

  const runsBefore = (await (await fetch(`${apiBase}/runs?include_private=true`)).json()).count;
  await page.goto(uiBase, { waitUntil: "networkidle" });
  await page.getByTestId("simple-shell").waitFor({ timeout: 15000 });
  await page.getByTestId("simple-workspace-source").click();
  await page.getByTestId("source-workbench").waitFor({ timeout: 15000 });
  await page.getByTestId("source-impl-select").selectOption({ label: "local-cuda-example-silu" });
  await page.getByTestId("source-editor").waitFor({ timeout: 10000 });
  const editor = page.getByTestId("source-editor");
  const baselineText = await editor.inputValue();
  const revisionText = `// stage16 e2e revision\n${baselineText}`;
  await editor.fill(revisionText);
  await page.getByTestId("simple-workspace-source").click();
  await page.getByTestId("source-workbench").waitFor({ timeout: 15000 });
  assert(
    ((await page.getByTestId("experiment-toggle").textContent()) || "").includes("未保存"),
    "collapsed summary must mark draft unsaved",
  );
  assert(
    (await page.getByTestId("experiment-drawer").count()) === 0,
    "experiment tools must be collapsed by default",
  );
  await page.getByTestId("experiment-toggle").click();
  await page.getByTestId("experiment-drawer").waitFor();
  await page.getByTestId("draft-unsaved-badge").waitFor();
  assert(
    ((await page.getByTestId("draft-unsaved-badge").textContent()) || "").includes("未保存"),
    "draft must be marked unsaved before save",
  );
  await page.getByTestId("save-revision-button").click();
  await page.getByTestId("save-revision-confirm-text").waitFor({ timeout: 10000 });
  assert(
    (await page.locator('[data-testid="draft-unsaved-badge"]').textContent()).includes("未保存"),
    "draft must remain unsaved until explicit confirmation",
  );
  await page.getByTestId("confirm-save-revision").click();
  await page.getByTestId("save-revision-status").waitFor({ timeout: 15000 });
  assert(
    ((await page.getByTestId("save-revision-status").textContent()) || "").includes("已保存不可变修订"),
    "revision save status missing",
  );
  await page.getByTestId("revision-detail").waitFor({ timeout: 15000 });
  assert(
    ((await page.getByTestId("revision-diff").textContent()) || "").includes("stage16 e2e revision"),
    "revision diff does not show saved draft edit",
  );
  assert(
    ((await page.getByTestId("draft-unsaved-badge").textContent()) || "").includes("已保存为修订"),
    "saved draft badge did not update",
  );
  assert(
    !readFileSync(path.join(repoDir, "examples/local_cuda/silu.cu"), "utf-8").includes(
      "stage16 e2e revision",
    ),
    "revision save modified repository source",
  );
  const revisionList = await (await fetch(`${apiBase}/revisions?include_private=true`)).json();
  assert(revisionList.count === 1, `expected 1 saved revision, got ${revisionList.count}`);
  const revisionId = revisionList.revisions[0].revision_id;

  // Non-formal preview: must not add formal RunRecords.
  await page.getByTestId("experiment-tab-preview").click();
  await page.getByTestId("experiment-pane-preview").waitFor();
  assert(
    ((await page.getByTestId("preview-nonformal-note").textContent()) || "").includes("不写入正式记录"),
    "preview must be visibly non-formal",
  );
  await page.getByTestId("revision-preview-button").click();
  await page
    .getByTestId("revision-preview-result")
    .waitFor({ timeout: 240000 });
  const previewStatus = await page
    .getByTestId("revision-preview-result")
    .getAttribute("data-preview-status");
  assert(previewStatus, "preview result missing status");
  if (expectRealBuild) {
    assert(previewStatus === "succeeded", `expected real preview success, got ${previewStatus}`);
    assert(
      ((await page.getByTestId("revision-preview-metrics").textContent()) || "").includes("中位"),
      "preview metrics missing",
    );
  } else {
    assert(
      previewStatus === "succeeded" ||
        (await page.getByTestId("revision-preview-reason").count()) > 0,
      "preview neither succeeded nor reported a reason",
    );
  }
  assert(
    ((await page.getByTestId("revision-preview-result").textContent()) || "").includes("formal=false"),
    "preview result must expose formal=false",
  );
  const previews = await (await fetch(`${apiBase}/previews?include_private=true`)).json();
  assert(previews.count >= 1, "preview was not recorded in previews store");
  assert(previews.previews[0].formal === false, "preview formal flag must be false");
  const runsAfterPreview = (await (await fetch(`${apiBase}/runs?include_private=true`)).json()).count;
  assert(
    runsAfterPreview === runsBefore,
    `preview polluted formal runs (${runsBefore} -> ${runsAfterPreview})`,
  );

  // Formal evaluation requires an explicit human approver.
  await page.getByTestId("experiment-tab-evaluation").click();
  await page.getByTestId("experiment-pane-evaluation").waitFor();
  const evalButton = page.getByTestId("revision-evaluate-button");
  assert(await evalButton.isDisabled(), "formal evaluation must require explicit approver");
  await page.getByTestId("evaluation-approver").fill("负责人");
  assert(!(await evalButton.isDisabled()), "formal evaluation button did not enable after approver");
  await evalButton.click();
  await page
    .getByTestId("evaluation-result")
    .first()
    .waitFor({ timeout: 240000 });
  const evalStatus = await page
    .getByTestId("evaluation-result")
    .first()
    .getAttribute("data-evaluation-status");
  if (expectRealBuild) {
    assert(evalStatus === "succeeded", `expected real formal evaluation success, got ${evalStatus}`);
    assert(
      ((await page.getByTestId("evaluation-gate").first().textContent()) || "").includes("passed"),
      "formal evaluation gate status not passed",
    );
    assert(
      ((await page.getByTestId("evaluation-metrics").first().textContent()) || "").includes("中位"),
      "formal evaluation metrics missing",
    );
    const runsAfterEval = (await (await fetch(`${apiBase}/runs?include_private=true`)).json()).count;
    assert(
      runsAfterEval === runsBefore + 1,
      `formal evaluation must append exactly one RunRecord (${runsBefore} -> ${runsAfterEval})`,
    );
    const evaluations = (await (await fetch(`${apiBase}/evaluations?include_private=true`)).json()).evaluations;
    const evaluation = evaluations[evaluations.length - 1];
    assert(evaluation.run_id && evaluation.lineage?.revision_id === revisionId, "evaluation lineage does not point back to revision");
    assert(
      ((await page.getByTestId("evaluation-label-display").first().textContent()) || "").includes("待标注"),
      "unlabeled evaluation must show 待标注",
    );
    await page.getByTestId("open-label-form").first().click();
    await page.getByTestId("label-labeler").fill("负责人");
    await page.getByTestId("evaluation-label-select").selectOption("positive_optimization");
    await page.getByTestId("label-reason").fill("stage16 真实构建门禁通过且计时稳定（人工复核）");
    await page.getByTestId("label-submit").click();
    await page.waitForFunction(
      () => {
        const node = document.querySelector('[data-testid="evaluation-label-display"]');
        return node && (node.textContent || "").includes("正优化");
      },
      undefined,
      { timeout: 15000 },
    );
    const labels = await (await fetch(`${apiBase}/evaluations/${evaluation.evaluation_id}/labels?include_private=true`)).json();
    assert(labels.labels.length === 1 && labels.labels[0].labeler === "负责人", "human label API evidence missing");
  } else {
    assert(
      evalStatus === "succeeded" || evalStatus === "failed",
      `unexpected evaluation status ${evalStatus}`,
    );
  }

  // Collapse the drawer before the default-state screenshot: simple mode stays clean.
  await page.getByTestId("experiment-toggle").click();
  await page.getByTestId("experiment-drawer").waitFor({ state: "detached" });
  assert(
    ((await page.getByTestId("experiment-toggle").textContent()) || "").includes("评测 succeeded"),
    "collapsed summary should show formal evaluation status",
  );
  await page.evaluate(() => document.querySelector("#sources")?.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(200);
  await capture(page, "stage16-simple-experiment.png", { fullPage: false });

  // Detailed mode shows the same revision/evaluation/label lineage read-only.
  await page.getByTestId("mode-detailed").click();
  await page.getByTestId("revisions-panel").waitFor({ timeout: 15000 });
  assert(
    ((await page.getByTestId("revisions-panel").textContent()) || "").includes("源码修订与评测"),
    "detailed revisions panel missing",
  );
  await page.evaluate(() => document.querySelector("#revisions")?.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(200);
  const detailedPanelText = (await page.getByTestId("revisions-panel").textContent()) || "";
  assert(
    detailedPanelText.includes("源码修订与评测") && detailedPanelText.includes("标注"),
    "detailed revisions panel missing revision/evaluation summary",
  );
  if (expectRealBuild) {
    assert(
      detailedPanelText.includes("succeeded") &&
        detailedPanelText.includes("passed") &&
        detailedPanelText.includes("正优化"),
      "detailed revisions panel missing real evaluation/label state",
    );
  }

  assert(consoleErrors.length === 0, `stage16 console errors: ${consoleErrors.join(" | ")}`);
  assert(pageErrors.length === 0, `stage16 page errors: ${pageErrors.join(" | ")}`);
  await context.close();
  return {
    revision_id: revisionId,
    preview_status: previewStatus,
    evaluation_status: evalStatus,
    expect_real_build: expectRealBuild,
    runs_before: runsBefore,
    runs_after_preview: runsAfterPreview,
    runs_after_evaluation: (await (await fetch(`${apiBase}/runs?include_private=true`)).json()).count,
  };
}

function visualTolerance() {
  const raw = process.env.WG_VISUAL_TOLERANCE;
  const parsed = raw ? Number(raw) : 0.003;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0.003;
}

async function comparePng(browser, baselinePath, currentPath) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const baselineUrl =
      "data:image/png;base64," + readFileSync(baselinePath).toString("base64");
    const currentUrl =
      "data:image/png;base64," + readFileSync(currentPath).toString("base64");
    return await page.evaluate(
      async ({ baselineUrl, currentUrl }) => {
        const load = (src) =>
          new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error("failed to load image"));
            img.src = src;
          });
        const [baseline, current] = await Promise.all([
          load(baselineUrl),
          load(currentUrl),
        ]);
        if (baseline.width !== current.width || baseline.height !== current.height) {
          return {
            sameSize: false,
            ratio: 1,
            diffPixels: 0,
            total: baseline.width * baseline.height,
            message: `size ${baseline.width}x${baseline.height} vs ${current.width}x${current.height}`,
          };
        }
        const canvas = document.createElement("canvas");
        canvas.width = baseline.width;
        canvas.height = baseline.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(baseline, 0, 0);
        const baseData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(current, 0, 0);
        const currentData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let diffPixels = 0;
        let minX = canvas.width;
        let minY = canvas.height;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < canvas.height; y += 1) {
          for (let x = 0; x < canvas.width; x += 1) {
            const i = (y * canvas.width + x) * 4;
            if (
              Math.abs(baseData[i] - currentData[i]) > 2 ||
              Math.abs(baseData[i + 1] - currentData[i + 1]) > 2 ||
              Math.abs(baseData[i + 2] - currentData[i + 2]) > 2
            ) {
              diffPixels += 1;
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        return {
          sameSize: true,
          diffPixels,
          total: canvas.width * canvas.height,
          ratio: diffPixels / (canvas.width * canvas.height),
          box: diffPixels > 0 ? [minX, minY, maxX, maxY] : null,
        };
      },
      { baselineUrl, currentUrl },
    );
  } finally {
    await context.close();
  }
}

async function checkVisualRegression(browser) {
  if (skipRegression) return [];
  ensureDir(baselineDir);
  const tolerance = visualTolerance();
  const mismatches = [];
  for (const screenshot of screenshots) {
    const name = path.basename(screenshot);
    const baseline = path.join(baselineDir, name);
    if (updateBaselines) {
      copyFileSync(screenshot, baseline);
      continue;
    }
    if (!existsSync(baseline)) {
      mismatches.push(`${name}: missing baseline`);
      continue;
    }
    if (sha256(screenshot) === sha256(baseline)) continue;
    const diff = await comparePng(browser, baseline, screenshot);
    if (!diff.sameSize || diff.ratio > tolerance) {
      const detail = diff.sameSize
        ? `ratio ${(diff.ratio * 100).toFixed(3)}% > ${(tolerance * 100).toFixed(3)}% (${diff.diffPixels}px, box ${JSON.stringify(diff.box)})`
        : diff.message;
      mismatches.push(`${name}: visual mismatch ${detail}`);
    }
  }
  if (mismatches.length > 0) {
    fail(
      `visual regression mismatches (run with WG_UPDATE_BASELINES=1 to refresh): ${mismatches.join(", ")}`,
    );
  }
  return screenshots.map((item) => path.basename(item));
}

async function main() {
  ensureDir(path.join(evidenceDir, "screenshots"));
  ensureDir(path.join(evidenceDir, "downloads"));
  prepareWorkData();
  let browser;
  try {
    await ensureServers();
    browser = await chromium.launch(browserLaunchOptions());
    await runMainFlow(browser);
    await runStateFlow(browser);
    await runDiagnosisFlow(browser);
    await runPublicReportFlow(browser);
    await runSimpleFlow(browser);
    const stage16 = await runStage16Flow(browser);
    const compared = await checkVisualRegression(browser);
    const summary = {
      generated_at: new Date().toISOString(),
      source_data_dir: sourceDataDir,
      data_dir: dataDir,
      stage16_flow: stage16,
      screenshots: screenshots.map((item) => path.relative(repoDir, item)),
      downloads: downloads.map((item) => path.relative(repoDir, item)),
      regression_baselines: compared,
      visual_regression_updated: updateBaselines,
      visual_regression_tolerance: visualTolerance(),
    };
    writeFileSync(
      path.join(evidenceDir, prefixed("summary.json")),
      JSON.stringify(summary, null, 2) + "\n",
      "utf-8",
    );
    console.log(
      `E2E passed: ${screenshots.length} screenshots, ${downloads.length} downloads, evidence: ${evidenceDir}`,
    );
  } finally {
    if (browser) await browser.close();
    await stopServers();
  }
}

main().catch((error) => {
  console.error(error.stack || String(error));
  process.exitCode = 1;
});
