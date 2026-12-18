import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const repoDir = path.resolve(webDir, "..");
const dataDir = path.resolve(
  process.env.WG_E2E_DATA || path.join(repoDir, "tmp/stage9-runs/local-data"),
);
const evidenceDir = path.resolve(
  process.env.WG_E2E_EVIDENCE ||
    path.join(repoDir, "tmp/stage12-evidence/browser"),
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

  await page.goto(uiBase, { waitUntil: "networkidle" });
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

  // SVG export + public-only filtering + embedded styles
  const pageSvgStyle = await page.evaluate(() => {
    const axis = document.querySelector("#charts .axis-line");
    const tick = document.querySelector("#charts .tick");
    const point =
      document.querySelector("#charts .point-good") ||
      document.querySelector("#charts .point-bad");
    return {
      axis: axis ? getComputedStyle(axis).stroke : null,
      tick: tick ? getComputedStyle(tick).fill : null,
      point: point ? getComputedStyle(point).fill : null,
    };
  });
  const svgExport = page.getByTestId("export-svg").first();
  assert((await svgExport.count()) > 0, "expected at least one SVG export button");
  const svgPromise = page.waitForEvent("download");
  await svgExport.click();
  const svgDownload = await svgPromise;
  assert(
    (svgDownload.suggestedFilename() || "").endsWith(".svg"),
    "SVG download filename is not .svg",
  );
  const svgFile = await saveDownload(svgDownload, "chart-public.svg");
  const svgText = readFileSync(svgFile, "utf-8");
  assert(svgText.includes("<svg"), "exported SVG is missing <svg>");
  assert(svgText.includes("<style"), "exported SVG is missing embedded styles");
  assert(svgText.includes(".axis-line"), "exported SVG styles missing axis rules");
  assert(!svgText.includes("var(--"), "exported SVG still depends on CSS variables");
  assert(!svgText.includes('data-visibility="private"'), "exported SVG leaked private elements");
  assert(!svgText.includes('data-visibility="closed"'), "exported SVG leaked closed elements");
  assert(!svgText.includes("local_cuda@1"), "exported SVG leaked private implementation label");
  const svgStandalone = await context.newPage();
  await svgStandalone.goto(`file://${svgFile}`);
  const standaloneStyle = await svgStandalone.evaluate(() => {
    const axis = document.querySelector(".axis-line");
    const tick = document.querySelector(".tick");
    return {
      axis: axis ? getComputedStyle(axis).stroke : null,
      tick: tick ? getComputedStyle(tick).fill : null,
    };
  });
  assert(
    standaloneStyle.axis && pageSvgStyle.axis && standaloneStyle.axis === pageSvgStyle.axis,
    `standalone SVG axis style mismatch (${standaloneStyle.axis} vs ${pageSvgStyle.axis})`,
  );
  assert(
    standaloneStyle.tick && pageSvgStyle.tick && standaloneStyle.tick === pageSvgStyle.tick,
    `standalone SVG tick style mismatch (${standaloneStyle.tick} vs ${pageSvgStyle.tick})`,
  );
  await svgStandalone.close();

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
      /\/(runs|views|charts|diagnosis|candidates|builds|coverage|environment)(\?|$)/,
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
    await page.goto(uiBase, { waitUntil: "networkidle" });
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
  await page.goto(uiBase, { waitUntil: "networkidle" });
  await page.getByTestId("diagnosis-entry").first().waitFor({ timeout: 15000 });
  assert((await page.getByTestId("diagnosis-entry").count()) > 0, "expected real diagnosis entries");
  assert(
    (await page.locator('[data-testid^="rule-doc-"][open]').count()) === 0,
    "rule guide docs should be collapsed by default",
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
  await page.goto(uiBase, { waitUntil: "networkidle" });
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
  let browser;
  try {
    await ensureServers();
    browser = await chromium.launch(browserLaunchOptions());
    await runMainFlow(browser);
    await runStateFlow(browser);
    await runDiagnosisFlow(browser);
    await runPublicReportFlow(browser);
    const compared = await checkVisualRegression(browser);
    const summary = {
      generated_at: new Date().toISOString(),
      data_dir: dataDir,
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
