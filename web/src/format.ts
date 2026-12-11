export function formatMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return `${value.toFixed(4)} ms`;
}

export function formatCi(
  ci: { lower: number; upper: number } | null | undefined,
): string {
  if (!ci) {
    return "—";
  }
  return `[${ci.lower.toFixed(4)}, ${ci.upper.toFixed(4)}]`;
}

export function shortHash(hash: string): string {
  return hash.slice(0, 10);
}
