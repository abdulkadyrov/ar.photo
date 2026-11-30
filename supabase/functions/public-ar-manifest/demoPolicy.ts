export function demoManifestPolicy(value: unknown, now = Date.now()) {
  const data = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  if (data.isDemo !== true) return { expired: false, ttl: 300, demo: undefined };
  const expiresAt = typeof data.expiresAt === "string" ? data.expiresAt : "";
  const expires = Date.parse(expiresAt);
  if (!Number.isFinite(expires)) throw new Error("Invalid demo deadline");
  const seconds = Math.floor((expires - now) / 1000);
  return {
    expired: data.expired === true || seconds < 1,
    ttl: Math.max(1, Math.min(300, seconds)),
    demo: { expiresAt },
  };
}
