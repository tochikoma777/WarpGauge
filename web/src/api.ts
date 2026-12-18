export const includePrivateQuery = "include_private=true";

export async function fetchJson<T>(
  path: string,
  options: { includePrivate?: boolean; signal?: AbortSignal } = {},
): Promise<T> {
  const { includePrivate = false, signal } = options;
  let url = path;
  if (includePrivate) {
    const separator = path.includes("?") ? "&" : "?";
    url = `${path}${separator}${includePrivateQuery}`;
  }
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

export function fetchPrivateJson<T>(
  path: string,
  signal?: AbortSignal,
): Promise<T> {
  return fetchJson<T>(path, { includePrivate: true, signal });
}

export function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}
