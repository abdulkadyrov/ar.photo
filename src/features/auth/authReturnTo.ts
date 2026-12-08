/** Only in-app absolute paths can survive an authentication redirect. */
export function authReturnTo(search: string, state?: unknown): string {
  const candidate =
    new URLSearchParams(search).get("next") ??
    (state && typeof state === "object" && "from" in state ? state.from : undefined);
  return typeof candidate === "string" &&
    /^\/(?:try|create|dashboard|projects|groups|items|media|analytics|qr-codes|profile|settings|support|camera|gifts|postcards|admin)(?:[/?#]|$)/.test(
      candidate,
    ) &&
    !candidate.includes("\\") &&
    ![...candidate].some((char) => char.charCodeAt(0) < 32)
    ? candidate
    : "/dashboard";
}
export function authLink(path: "/login" | "/register", returnTo: string) {
  return returnTo === "/dashboard" ? path : `${path}?next=${encodeURIComponent(returnTo)}`;
}
