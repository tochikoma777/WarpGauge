import { describe, expect, it } from "vitest";

import { sourceLanguage, tokenizeSource } from "./syntaxHighlight";

describe("syntaxHighlight", () => {
  it("classifies CUDA keywords, types, strings, comments and preprocessor", () => {
    const code = [
      "#include <cuda_runtime.h>",
      "__global__ void silu(float* x) {",
      "  // scale output",
      '  const char* mode = "fast";',
      "  int n = 42;",
      "  return x[n];",
      "}",
    ].join("\n");
    const tokens = tokenizeSource(code, "cuda_cpp", "silu.cu");
    const kinds = new Map(tokens.map((token) => [token.text.trim(), token.kind]));
    expect(kinds.get("__global__")).toBe("keyword");
    expect(kinds.get("void")).toBe("type");
    expect(kinds.get("float")).toBe("type");
    expect(kinds.get("silu")).toBe("function");
    expect(kinds.get("// scale output")).toBe("comment");
    expect(kinds.get('"fast"')).toBe("string");
    expect(kinds.get("42")).toBe("number");
    expect(kinds.get("#include <cuda_runtime.h>")).toBe("preprocessor");
    expect(tokens.map((token) => token.text).join("")).toBe(code);
  });

  it("classifies Python source and falls back to plain when unknown", () => {
    const code = 'def run(x):\n    # note\n    return None\n';
    const tokens = tokenizeSource(code, "triton", "kernel.py");
    expect(tokens.find((token) => token.text === "def")?.kind).toBe("keyword");
    expect(tokens.find((token) => token.text === "# note")?.kind).toBe("comment");
    expect(tokens.find((token) => token.text === "None")?.kind).toBe("keyword");
    expect(sourceLanguage("python", "a.py")).toBe("python");
    expect(sourceLanguage("unknown", "README")).toBe("plain");
    expect(tokenizeSource("plain text", "unknown", "README")).toEqual([
      { text: "plain text", kind: "plain" },
    ]);
  });
});
