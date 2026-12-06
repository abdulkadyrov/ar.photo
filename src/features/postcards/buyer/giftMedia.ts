export const collection = [
  { id: "moon", title: "Под луной", category: "Романтика", cover: "love-moon" },
  { id: "wishes", title: "Тёплые пожелания", category: "Поздравления", cover: "march-8" },
] as const;
export type GiftClip = (typeof collection)[number];
export type GiftSound = { title: string; file: File } | { title: string; clip: GiftClip };
export const catalogMediaUrl = (clip: GiftClip, format: "mp4" | "m4a") =>
  import.meta.env.BASE_URL + "gift-media/" + clip.id + "." + format;

const usageKey = "khanzama.gift-media.uses.v1";
export function uses(id: string): number {
  try {
    const count = Number(localStorage.getItem(usageKey + "." + id));
    return Number.isSafeInteger(count) && count > 0 ? count : 0;
  } catch {
    return 0;
  }
}
export function recordGiftUse(clip: GiftClip) {
  try {
    localStorage.setItem(usageKey + "." + clip.id, String(uses(clip.id) + 1));
  } catch {
    /* Storage is optional. */
  }
}

export async function loadGiftMedia(clip: GiftClip, format: "mp4" | "m4a", signal: AbortSignal) {
  const result = await fetch(catalogMediaUrl(clip, format), { signal });
  if (!result.ok) throw new Error("Не удалось загрузить материал из каталога. Попробуйте ещё раз.");
  return new File([await result.blob()], clip.id + "." + format, {
    type: format === "mp4" ? "video/mp4" : "audio/mp4",
  });
}
