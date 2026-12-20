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

export async function postPrivateJson<T>(
  path: string,
  body: unknown,
): Promise<T> {
  const separator = path.includes("?") ? "&" : "?";
  const url = `${path}${separator}${includePrivateQuery}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    let detail: unknown = null;
    try {
      detail = await response.json();
    } catch {
      detail = null;
    }
    const message =
      detail && typeof detail === "object" && "detail" in detail
        ? JSON.stringify((detail as { detail: unknown }).detail)
        : `HTTP ${response.status}`;
    throw new Error(`${path}: ${message}`);
  }
  return (await response.json()) as T;
}

export function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}
