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
    path.join(repoDir, "tmp/stage10-evidence/browser"),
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

async function ensureServers() {
  assert(existsSync(dataDir), `evidence data dir not found: ${dataDir}`);
  assert(
    existsSync(path.join(repoDir, ".venv/bin/warp-gauge")),
    "missing .venv/bin/warp-gauge; install [dev] first",
  );

  let api = null;
  if (!(await isReachable(`${apiBase}/health`))) {
    api = spawnServer(
      path.join(repoDir, ".venv/bin/warp-gauge"),
      [
        "serve",
        "--data",
        dataDir,
        "--host",
        "127.0.0.1",
        "--port",
        "8000",
      ],
      { cwd: repoDir },
    );
    try {
      await waitForHttp(`${apiBase}/health`);
    } catch (error) {
      throw new Error(`${error.message}\nAPI output:\n${api.getOutput()}`);
    }
  }

  let ui = null;
  if (!(await isReachable(uiBase))) {
    ui = spawnServer(
      "npm",
      ["run", "dev", "--", "--host", "127.0.0.1", "--port", "5173", "--strictPort"],
      { cwd: webDir },
    );
    try {
      await waitForHttp(uiBase);
    } catch (error) {
      throw new Error(`${error.message}\nVite output:\n${ui.getOutput()}`);
    }
  }
  return { api, ui };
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
  if (buildId) {
    assert(!reportHtml.includes(buildId), "public report leaked private build id");
    assert(
      !reportHtml.includes(logText.slice(0, 24)),
      "public report leaked build log content",
    );
  }

  // SVG export + public-only filtering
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
  assert(!svgText.includes('data-visibility="private"'), "exported SVG leaked private elements");

  // Rule guidance -> retest chart links
  assert(
    (await page.getByTestId("rule-guide-panel").isVisible()),
    "rule guide panel is not visible",
  );
  const guideDoc = page.getByTestId("rule-doc-launch_overhead");
  await guideDoc.locator("summary").click();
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
  await candidatesPanel.scrollIntoViewIfNeeded();
  await capture(page, "desktop-light-candidates.png", { fullPage: false });
  const diagnosisPanel = page.locator("#diagnosis");
  if ((await diagnosisPanel.count()) > 0) {
    await diagnosisPanel.scrollIntoViewIfNeeded();
    await capture(page, "desktop-light-diagnosis.png", { fullPage: false });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await clickThemeUntil(page, "dark");
  await capture(page, "desktop-dark-top.png", { fullPage: false });
  await clickThemeUntil(page, "light");

  const desktopOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  assert(!desktopOverflow, "desktop layout has horizontal overflow");

  // Mobile responsiveness
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  const mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  assert(!mobileOverflow, "mobile layout has horizontal overflow");
  await capture(page, "mobile-light-top.png", { fullPage: false });
  await clickThemeUntil(page, "dark");
  await capture(page, "mobile-dark-top.png", { fullPage: false });
  await clickThemeUntil(page, "light");
  await page.setViewportSize({ width: 1440, height: 1000 });

  assert(consoleErrors.length === 0, `console errors: ${consoleErrors.join(" | ")}`);
  assert(pageErrors.length === 0, `page errors: ${pageErrors.join(" | ")}`);
  await context.close();
}

async function runStateFlow(browser) {
  for (const mode of ["empty", "error", "failure"]) {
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
        if (mode === "failure") {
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
    await capture(page, `${mode}-state.png`, { fullPage: false });
    await context.close();
  }
}

function checkVisualRegression() {
  if (skipRegression) return [];
  ensureDir(baselineDir);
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
    if (sha256(screenshot) !== sha256(baseline)) {
      mismatches.push(`${name}: pixel/hash mismatch`);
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
    const compared = checkVisualRegression();
    const summary = {
      generated_at: new Date().toISOString(),
      data_dir: dataDir,
      screenshots: screenshots.map((item) => path.relative(repoDir, item)),
      downloads: downloads.map((item) => path.relative(repoDir, item)),
      regression_baselines: compared,
      visual_regression_updated: updateBaselines,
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
