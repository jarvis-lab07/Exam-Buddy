const ACTIVE_SCOPE_KEY = "exambuddy_active_user_scope";

export function getActiveUserScope(): string {
  if (typeof window === "undefined") return "guest";
  try {
    return localStorage.getItem(ACTIVE_SCOPE_KEY) || "guest";
  } catch {
    return "guest";
  }
}

export function getScopedKey(baseKey: string): string {
  return `${baseKey}:${getActiveUserScope()}`;
}

export function readScopedJson<T>(baseKey: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(getScopedKey(baseKey));
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeScopedJson<T>(baseKey: string, value: T): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(getScopedKey(baseKey), JSON.stringify(value));
  } catch (e) {
    console.error(`Failed to write scoped storage (${baseKey}):`, e);
  }
}

export function setActiveUserScope(scopeId: string | null | undefined): void {
  if (typeof window === "undefined") return;
  const nextScope = scopeId && scopeId.trim() ? scopeId.trim() : "guest";
  try {
    const prevScope = localStorage.getItem(ACTIVE_SCOPE_KEY) || "guest";
    localStorage.setItem(ACTIVE_SCOPE_KEY, nextScope);
    if (prevScope !== nextScope) {
      window.dispatchEvent(new Event("exam_buddy_auth_changed"));
      window.dispatchEvent(new Event("exam_buddy_subjects_updated"));
      window.dispatchEvent(new Event("exam_buddy_documents_updated"));
      window.dispatchEvent(new Event("exam_buddy_tasks_updated"));
      window.dispatchEvent(new Event("exam_buddy_flashcards_updated"));
    }
  } catch (e) {
    console.error("Failed to update user scope:", e);
  }
}
