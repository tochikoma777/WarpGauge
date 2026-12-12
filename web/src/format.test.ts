import { describe, expect, it } from "vitest";

import { formatCi, formatMs, formatRatio, formatWatermark, shortHash } from "./format";

describe("format", () => {
  it("formats finite milliseconds", () => {
    expect(formatMs(0.15519999)).toBe("0.1552 ms");
  });

  it("keeps missing values empty", () => {
    expect(formatMs(null)).toBe("—");
    expect(formatMs(undefined)).toBe("—");
  });

  it("formats confidence intervals", () => {
    expect(formatCi({ lower: 0.1, upper: 0.2 })).toBe("[0.1000, 0.2000]");
    expect(formatCi(null)).toBe("—");
  });

  it("shortens hashes", () => {
    expect(shortHash("abcdef0123456789")).toBe("abcdef0123");
  });

  it("formats ratios and missing values", () => {
    expect(formatRatio(0.125)).toBe("0.125");
    expect(formatRatio(null)).toBe("—");
  });

  it("builds a non-empty measurement watermark", () => {
    const text = formatWatermark({
      environment: "RTX 5090",
      env_id: "e".repeat(64),
      protocol_ids: ["b".repeat(64)],
      dtypes: ["fp32"],
      shape_ids: ["mha_base"],
      session_count: 3,
      date_count: 1,
      visibility: "local",
    });
    expect(text).toContain("RTX 5090");
    expect(text).toContain("会话 3");
    expect(text).toContain("日期 1");
    expect(text).toContain("本地私有模式");
  });
});
