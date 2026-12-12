// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { serializeSvg } from "./export";

function svgWith(visibility: string, label: string): SVGGElement {
  const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
  group.setAttribute("data-visibility", visibility);
  group.textContent = label;
  return group;
}

describe("serializeSvg", () => {
  it("keeps public nodes and removes private/closed nodes", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.appendChild(svgWith("public", "public-impl"));
    svg.appendChild(svgWith("private", "private-impl"));
    svg.appendChild(svgWith("closed", "closed-impl"));

    const text = serializeSvg(svg as SVGSVGElement);
    expect(text).toContain("public-impl");
    expect(text).not.toContain("private-impl");
    expect(text).not.toContain("closed-impl");
    expect(text).toContain('xmlns="http://www.w3.org/2000/svg"');
  });

  it("can retain private nodes for local export", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.appendChild(svgWith("private", "private-impl"));
    expect(serializeSvg(svg as SVGSVGElement, { publicOnly: false })).toContain(
      "private-impl",
    );
  });
});
