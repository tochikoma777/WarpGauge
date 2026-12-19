export type ExportOptions = {
  publicOnly?: boolean;
};

const PRIVATE_SELECTOR = '[data-visibility="private"], [data-visibility="closed"]';

const FALLBACK_PALETTE: Record<string, string> = {
  "--surface": "#ffffff",
  "--surface-2": "#f1f5fa",
  "--surface-3": "#e8eef7",
  "--text": "#142033",
  "--text-strong": "#0b1524",
  "--muted": "#5b6d82",
  "--border": "#d8e2ee",
  "--accent": "#2457e6",
  "--good": "#157a4a",
  "--bad": "#c22b35",
  "--grid": "#dce5ef",
  "--series-0": "#2457e6",
  "--series-1": "#c66a0a",
  "--series-2": "#7338c9",
  "--series-3": "#0e756d",
  "--series-4": "#b32663",
  "--series-5": "#2f7d32",
  "--series-6": "#9a5b13",
  "--series-7": "#4f46e5",
  "--heat-0": "#eff6ff",
  "--heat-1": "#dbeafe",
  "--heat-2": "#93c5fd",
  "--heat-3": "#2563eb",
  "--heat-4": "#1e3a8a",
  "--heat-text-0": "#0b1524",
  "--heat-text-1": "#0b1524",
  "--heat-text-2": "#0b1524",
  "--heat-text-3": "#ffffff",
  "--heat-text-4": "#ffffff",
  "--heat-failed": "#fde8e8",
  "--heat-failed-text": "#8f1d24",
  "--heat-missing": "#e8eef7",
  "--heat-missing-text": "#3d5168",
};

const PALETTE_NAMES = Object.keys(FALLBACK_PALETTE);

function readPalette(): Record<string, string> {
  const palette = { ...FALLBACK_PALETTE };
  if (typeof getComputedStyle !== "function" || typeof document === "undefined") {
    return palette;
  }
  const style = getComputedStyle(document.documentElement);
  for (const name of PALETTE_NAMES) {
    const value = style.getPropertyValue(name).trim();
    if (value) palette[name] = value;
  }
  return palette;
}

function resolveVars(value: string, palette: Record<string, string>): string {
  return value.replace(
    /var\(\s*(--[^),\s]+)(?:\s*,\s*[^)]+)?\)/g,
    (_match, name: string) => palette[name] ?? FALLBACK_PALETTE[name] ?? "#000000",
  );
}

function embedStyles(palette: Record<string, string>): string {
  const color = (name: string) => palette[name] ?? FALLBACK_PALETTE[name] ?? "#000000";
  return `
svg { font-family: "Inter", "Noto Sans SC", system-ui, sans-serif; color: ${color("--text")}; }
.axis-line { stroke: ${color("--grid")}; stroke-width: 1; }
.grid-line { stroke: ${color("--grid")}; stroke-width: 1; stroke-dasharray: 3 4; opacity: 0.9; }
.tick { fill: ${color("--muted")}; font-size: 12px; }
.axis-label { fill: ${color("--muted")}; font-size: 12px; }
.point-label { fill: ${color("--text")}; font-size: 12px; }
.bar-label { paint-order: stroke; stroke: ${color("--surface")}; stroke-width: 3px; stroke-linejoin: round; font-weight: 600; }
.cell-label { font-size: 12px; font-weight: 600; }
.cell-text-0 { fill: ${color("--heat-text-0")}; }
.cell-text-1 { fill: ${color("--heat-text-1")}; }
.cell-text-2 { fill: ${color("--heat-text-2")}; }
.cell-text-3 { fill: ${color("--heat-text-3")}; }
.cell-text-4 { fill: ${color("--heat-text-4")}; }
.cell-text-failed { fill: ${color("--heat-failed-text")}; }
.cell-text-missing { fill: ${color("--heat-missing-text")}; }
.heat-0 { fill: ${color("--heat-0")}; }
.heat-1 { fill: ${color("--heat-1")}; }
.heat-2 { fill: ${color("--heat-2")}; }
.heat-3 { fill: ${color("--heat-3")}; }
.heat-4 { fill: ${color("--heat-4")}; }
.heat-failed { fill: ${color("--heat-failed")}; }
.heat-missing { fill: ${color("--heat-missing")}; }
.point-good { fill: ${color("--good")}; opacity: 0.92; }
.point-bad { fill: ${color("--bad")}; }
.bar { fill: ${color("--accent")}; opacity: 0.85; }
.error-bar line { stroke: ${color("--text")}; stroke-width: 1.2; }
.node { fill: ${color("--surface-2")}; stroke: ${color("--border")}; }
.edge { stroke: ${color("--muted")}; stroke-width: 1; }
.placeholder { fill: ${color("--surface-2")}; stroke: ${color("--border")}; }
.empty-svg { fill: ${color("--muted")}; font-size: 13px; }
.series { fill: none; stroke-width: 2; }
.point-index { fill: #ffffff; font-size: 11px; font-weight: 800; pointer-events: none; }
.series.series-0 { stroke: ${color("--series-0")}; fill: none; }
.series.series-1 { stroke: ${color("--series-1")}; fill: none; }
.series.series-2 { stroke: ${color("--series-2")}; fill: none; }
.series.series-3 { stroke: ${color("--series-3")}; fill: none; }
.series.series-4 { stroke: ${color("--series-4")}; fill: none; }
.series.series-5 { stroke: ${color("--series-5")}; fill: none; }
.series.series-6 { stroke: ${color("--series-6")}; fill: none; }
.series.series-7 { stroke: ${color("--series-7")}; fill: none; }
.series-point.series-0 { stroke: ${color("--series-0")}; fill: ${color("--series-0")}; }
.series-point.series-1 { stroke: ${color("--series-1")}; fill: ${color("--series-1")}; }
.series-point.series-2 { stroke: ${color("--series-2")}; fill: ${color("--series-2")}; }
.series-point.series-3 { stroke: ${color("--series-3")}; fill: ${color("--series-3")}; }
.series-point.series-4 { stroke: ${color("--series-4")}; fill: ${color("--series-4")}; }
.series-point.series-5 { stroke: ${color("--series-5")}; fill: ${color("--series-5")}; }
.series-point.series-6 { stroke: ${color("--series-6")}; fill: ${color("--series-6")}; }
.series-point.series-7 { stroke: ${color("--series-7")}; fill: ${color("--series-7")}; }
.selectable.selected .cell-rect { stroke: ${color("--accent")}; stroke-width: 2; }
.selectable.selected .point-good,
.selectable.selected .point-bad,
.selectable.selected .bar { filter: none; }
`.trim();
}

export function serializeSvg(
  svg: SVGSVGElement,
  { publicOnly = true }: ExportOptions = {},
): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  if (!clone.getAttribute("xmlns")) {
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }
  if (publicOnly) {
    clone.querySelectorAll(PRIVATE_SELECTOR).forEach((node) => node.remove());
    // Chart-level descriptions can mention every source record hash; rebuild a
    // public-safe description after private/closed nodes are removed.
    clone.querySelectorAll("desc").forEach((node) => {
      node.textContent = "WarpGauge public chart export (private / closed filtered)";
    });
  }
  const palette = readPalette();
  clone.querySelectorAll("*").forEach((node) => {
    for (const attribute of Array.from(node.attributes)) {
      if (attribute.value.includes("var(")) {
        node.setAttribute(attribute.name, resolveVars(attribute.value, palette));
      }
    }
  });
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = `\n${embedStyles(palette)}\n`;
  clone.insertBefore(style, clone.firstChild);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(
    clone,
  )}`;
}

export function downloadSvg(
  svg: SVGSVGElement,
  filename: string,
  options: ExportOptions = {},
): void {
  const payload = serializeSvg(svg, options);
  const blob = new Blob([payload], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function countPublicDataNodes(svg: SVGSVGElement): {
  total: number;
  public: number;
} {
  const nodes = Array.from(svg.querySelectorAll("[data-visibility]"));
  const hidden = nodes.filter((node) => {
    const value = node.getAttribute("data-visibility");
    return value === "private" || value === "closed";
  });
  return { total: nodes.length, public: nodes.length - hidden.length };
}
