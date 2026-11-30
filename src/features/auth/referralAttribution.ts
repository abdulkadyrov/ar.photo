const STORAGE_KEY = "khanzama-referral-v1";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{2,39}$/;

export function readReferralCode(now = Date.now()): string | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as { code?: unknown; capturedAt?: unknown };
    if (
      typeof value.code !== "string" ||
      !CODE_PATTERN.test(value.code) ||
      typeof value.capturedAt !== "number" ||
      !Number.isFinite(value.capturedAt) ||
      value.capturedAt > now ||
      now - value.capturedAt >= MAX_AGE_MS
    ) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return value.code;
  } catch {
    return null;
  }
}

// First valid visit is retained for 30 days. Attribution grants no access;
// the server validates and freezes it only when a new user is created.
export function captureReferral(search: string, now = Date.now()): void {
  const code = new URLSearchParams(search).get("ref")?.trim().toLowerCase();
  if (!code || !CODE_PATTERN.test(code) || readReferralCode(now)) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ code, capturedAt: now }));
  } catch {
    /* Registration remains usable when browser storage is unavailable. */
  }
}

export function clearReferral(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* Storage may be blocked. */
  }
}
