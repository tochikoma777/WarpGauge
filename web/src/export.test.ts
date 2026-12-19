// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { countPublicDataNodes, serializeSvg } from "./export";

function svgWith(visibility: string, label: string): SVGGElement {
  const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
  group.setAttribute("data-visibility", visibility);
  group.textContent = label;
  return group;
}

function baseSvg(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const desc = document.createElementNS("http://www.w3.org/2000/svg", "desc");
  desc.textContent = "sources public-hash, private-hash-secret";
  svg.appendChild(desc);
  const axis = document.createElementNS("http://www.w3.org/2000/svg", "line");
  axis.setAttribute("class", "axis-line");
  svg.appendChild(axis);
  return svg;
}

describe("serializeSvg", () => {
  it("keeps public nodes and removes private/closed nodes including descriptions", () => {
    const svg = baseSvg();
    svg.appendChild(svgWith("public", "public-impl"));
    svg.appendChild(svgWith("private", "private-impl"));
    svg.appendChild(svgWith("closed", "closed-impl"));

    const text = serializeSvg(svg as SVGSVGElement);
    expect(text).toContain("public-impl");
    expect(text).not.toContain("private-impl");
    expect(text).not.toContain("closed-impl");
    expect(text).not.toContain("private-hash-secret");
    expect(text).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(text).toContain("<style");
    expect(text).toContain(".axis-line");
    expect(text).toContain(".point-good");
    expect(text).toContain(".heat-failed");
    expect(text).not.toContain("var(--");
    expect(text).toMatch(/\.axis-line \{[^}]*stroke: #[0-9a-f]{6}/i);
  });

  it("resolves CSS variables in inline attributes when embedding", () => {
    const svg = baseSvg();
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("fill", "var(--good)");
    svg.appendChild(rect);
    const text = serializeSvg(svg as SVGSVGElement);
    expect(text).not.toContain("var(--good)");
    expect(text).toContain('fill="#157a4a"');
  });

  it("can retain private nodes for local export", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.appendChild(svgWith("private", "private-impl"));
    const text = serializeSvg(svg as SVGSVGElement, { publicOnly: false });
    expect(text).toContain("private-impl");
    expect(text).toContain("<style");
  });
});

describe("countPublicDataNodes", () => {
  it("counts total and public-visible data nodes for empty export detection", () => {
    const svg = baseSvg();
    svg.appendChild(svgWith("public", "public-impl"));
    svg.appendChild(svgWith("private", "private-impl"));
    svg.appendChild(svgWith("closed", "closed-impl"));
    expect(countPublicDataNodes(svg)).toEqual({ total: 3, public: 1 });

    const allPrivate = baseSvg();
    allPrivate.appendChild(svgWith("private", "private-impl"));
    expect(countPublicDataNodes(allPrivate)).toEqual({ total: 1, public: 0 });
  });
});
