export function normalizeWhatsAppPhone(value: string): string {
  const compact = value.trim().replace(/[\s()-]/g, "");
  return /^8\d{10}$/.test(compact) ? "+7" + compact.slice(1) : compact;
}

export function isWhatsAppPhone(value: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(value);
}
