export type GiftClip = {
  id: string;
  title: string;
  category: string;
  kind: "video" | "audio";
  groupId?: string | null;
  orientation?: "portrait" | "landscape" | "square" | null;
  cover?: string;
  url?: string;
  path?: string;
};
export const collection: GiftClip[] = [
  { id: "moon", title: "Под луной", category: "Романтика", kind: "video", orientation: "portrait", cover: "love-moon" },
  { id: "wishes", title: "Тёплые пожелания", category: "Поздравления", kind: "video", orientation: "portrait", cover: "march-8" },
];
export type GiftSound = { title: string; file: File } | { title: string; clip: GiftClip };
export const catalogMediaUrl = (clip: GiftClip, format: "mp4" | "m4a") =>
  clip.url ?? import.meta.env.BASE_URL + "gift-media/" + clip.id + "." + format;
export const giftCover = (clip: GiftClip) =>
  clip.cover ? import.meta.env.BASE_URL + "postcards/previews/" + clip.cover + "-v1.webp" : undefined;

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
  const blob = await result.blob();
  if (clip.path) {
    // A video's soundtrack is read from the same container by the audio mixer.
    const name = clip.path.split("/").pop()!;
    const extension = name.split(".").pop()?.toLowerCase();
    const type =
      clip.kind === "video"
        ? "video/mp4"
        : extension === "mp3"
          ? "audio/mpeg"
          : extension === "wav"
            ? "audio/wav"
            : "audio/mp4";
    return new File([blob], name, { type });
  }
  return new File([blob], clip.id + "." + format, {
    type: format === "mp4" ? "video/mp4" : "audio/mp4",
  });
}
