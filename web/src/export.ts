export type ExportOptions = {
  publicOnly?: boolean;
};

const PRIVATE_SELECTOR = '[data-visibility="private"], [data-visibility="closed"]';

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
  }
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
