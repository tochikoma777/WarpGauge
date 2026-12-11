import { describe, expect, it } from "vitest";

import { formatCi, formatMs, shortHash } from "./format";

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
});
