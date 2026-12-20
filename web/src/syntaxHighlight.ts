export type SourceTokenKind =
  | "plain"
  | "comment"
  | "string"
  | "number"
  | "keyword"
  | "type"
  | "preprocessor"
  | "function";

export type SourceToken = {
  text: string;
  kind: SourceTokenKind;
};

const CUDA_KEYWORDS = new Set([
  "auto", "break", "case", "const", "constexpr", "continue", "default", "do",
  "else", "enum", "extern", "for", "goto", "if", "inline", "namespace", "new",
  "operator", "private", "protected", "public", "register", "return", "sizeof",
  "static", "struct", "switch", "template", "this", "throw", "try", "typedef",
  "typename", "union", "using", "virtual", "volatile", "while", "true", "false",
  "nullptr", "define", "include", "ifdef", "ifndef", "endif", "pragma",
  "__global__", "__device__", "__host__", "__shared__", "__constant__",
  "__restrict__", "__launch_bounds__", "__forceinline__", "asm",
]);

const CUDA_TYPES = new Set([
  "bool", "char", "double", "float", "int", "long", "short", "signed",
  "unsigned", "void", "wchar_t", "size_t", "ptrdiff_t", "uint8_t", "uint16_t",
  "uint32_t", "uint64_t", "int8_t", "int16_t", "int32_t", "int64_t", "half",
  "half2", "bfloat16", "nv_bfloat16", "dim3", "cudaError_t", "cudaStream_t",
  "float2", "float4", "int2", "int4", "uint2", "uint4", "uchar4",
]);

const PYTHON_KEYWORDS = new Set([
  "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
  "del", "elif", "else", "except", "False", "finally", "for", "from", "global",
  "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass",
  "raise", "return", "True", "try", "while", "with", "yield",
]);

const PYTHON_TYPES = new Set([
  "bool", "bytes", "dict", "float", "int", "list", "object", "set", "str",
  "tuple", "type", "Exception", "ValueError", "RuntimeError", "Optional", "Any",
]);

export function sourceLanguage(language: string | null | undefined, path = ""): "cuda" | "python" | "plain" {
  const lowerPath = path.toLowerCase();
  const lowerLang = (language ?? "").toLowerCase();
  if (
    lowerLang.includes("cuda") ||
    lowerLang === "cuda_cpp" ||
    /\.(cu|cuh|cpp|cc|cxx|h|hpp)$/.test(lowerPath)
  ) {
    return "cuda";
  }
  if (lowerLang.includes("python") || lowerPath.endsWith(".py")) {
    return "python";
  }
  return "plain";
}

type Pattern = {
  regex: RegExp;
  kind: SourceTokenKind | "identifier";
};

const CUDA_PATTERNS: Pattern[] = [
  { regex: /\/\/[^\n]*/, kind: "comment" },
  { regex: /\/\*[\s\S]*?\*\//, kind: "comment" },
  { regex: /^[ \t]*#[^\n]*/m, kind: "preprocessor" },
  { regex: /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/, kind: "string" },
  { regex: /\b(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[fFulL]*)\b/, kind: "number" },
  { regex: /[A-Za-z_][A-Za-z0-9_]*/, kind: "identifier" },
];

const PYTHON_PATTERNS: Pattern[] = [
  { regex: /#[^\n]*/, kind: "comment" },
  { regex: /(?:"""[\s\S]*?"""|'''[\s\S]*?''')/m, kind: "string" },
  { regex: /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/, kind: "string" },
  { regex: /\b(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[jJ]?)\b/, kind: "number" },
  { regex: /[A-Za-z_][A-Za-z0-9_]*/, kind: "identifier" },
];

function combinedRegex(patterns: Pattern[]): RegExp {
  return new RegExp(patterns.map((item) => `(?<p${patterns.indexOf(item)}>${item.regex.source})`).join("|"), "gm");
}

const CUDA_RUNNER = combinedRegex(CUDA_PATTERNS);
const PYTHON_RUNNER = combinedRegex(PYTHON_PATTERNS);

export function tokenizeSource(code: string, language: string | null | undefined, path = ""): SourceToken[] {
  const kind = sourceLanguage(language, path);
  if (kind === "plain" || !code) {
    return [{ text: code, kind: "plain" }];
  }
  const patterns = kind === "cuda" ? CUDA_PATTERNS : PYTHON_PATTERNS;
  const runner = kind === "cuda" ? CUDA_RUNNER : PYTHON_RUNNER;
  const keywords = kind === "cuda" ? CUDA_KEYWORDS : PYTHON_KEYWORDS;
  const types = kind === "cuda" ? CUDA_TYPES : PYTHON_TYPES;
  const tokens: SourceToken[] = [];
  let cursor = 0;
  for (const match of code.matchAll(runner)) {
    const start = match.index ?? 0;
    if (start > cursor) {
      tokens.push({ text: code.slice(cursor, start), kind: "plain" });
    }
    const raw = match[0];
    const groupIndex = match.slice(1).findIndex((value) => value !== undefined);
    const pattern = patterns[groupIndex] ?? { kind: "plain" as const };
    let tokenKind: SourceTokenKind =
      pattern.kind === "identifier" ? "plain" : pattern.kind;
    if (pattern.kind === "identifier") {
      if (keywords.has(raw)) tokenKind = "keyword";
      else if (types.has(raw)) tokenKind = "type";
      else {
        const next = code.slice(start + raw.length).match(/^\s*\(/);
        if (next) tokenKind = "function";
      }
    }
    if (tokens.length > 0 && tokens[tokens.length - 1].kind === tokenKind) {
      tokens[tokens.length - 1].text += raw;
    } else {
      tokens.push({ text: raw, kind: tokenKind });
    }
    cursor = start + raw.length;
  }
  if (cursor < code.length) {
    tokens.push({ text: code.slice(cursor), kind: "plain" });
  }
  return tokens.length > 0 ? tokens : [{ text: code, kind: "plain" }];
}
