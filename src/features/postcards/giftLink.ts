export function giftLink(params: URLSearchParams, changes: Record<string, string | null>) {
  const next = new URLSearchParams(params);
  Object.entries(changes).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key)));
  return { pathname: "/gifts", search: next.toString() };
}
