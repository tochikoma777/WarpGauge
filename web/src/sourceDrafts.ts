export const DRAFT_KEY_PREFIX = "wg-source-draft:v1:";

export type StoredSourceDraft = {
  content: string;
  baseline_sha256: string;
  updated_at: string;
};

export function draftKey(
  component: string,
  implId: string,
  path: string,
  baselineSha256: string,
): string {
  return `${DRAFT_KEY_PREFIX}${encodeURIComponent(component)}:${implId}:${encodeURIComponent(path)}:${baselineSha256}`;
}

export function loadDraft(key: string): StoredSourceDraft | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSourceDraft>;
    if (typeof parsed.content !== "string") return null;
    if (typeof parsed.baseline_sha256 !== "string") return null;
    return {
      content: parsed.content,
      baseline_sha256: parsed.baseline_sha256,
      updated_at: typeof parsed.updated_at === "string" ? parsed.updated_at : "",
    };
  } catch {
    return null;
  }
}

export function saveDraft(
  key: string,
  content: string,
  baselineSha256: string,
): boolean {
  try {
    const payload: StoredSourceDraft = {
      content,
      baseline_sha256: baselineSha256,
      updated_at: new Date().toISOString(),
    };
    localStorage.setItem(key, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // storage unavailable; nothing to clear
  }
}
