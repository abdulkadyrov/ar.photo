import { loadGiftMedia, type GiftClip, type GiftSound } from "./giftMedia";
import { compressBuyerVideo, inspectBuyerVideo, postcardVideoMaxBytes } from "./postcardBuyerMedia";

export async function prepareGiftVideo(
  input: File | GiftClip,
  soundtrack: GiftSound | undefined,
  limits: { maxVideoBytes: number; maxVideoSeconds: number },
  signal: AbortSignal,
  progress: (value: number) => void,
  options: { quarterTurn?: boolean; frame?: File; speed?: number; volume?: number; mixOriginal?: boolean } = {},
) {
  const source = input instanceof File ? input : await loadGiftMedia(input, "mp4", signal);
  const maxBytes = Math.min(limits.maxVideoBytes, postcardVideoMaxBytes);
  const inputLimits = { ...limits, maxVideoBytes: 100 * 1024 * 1024 };
  const original = await inspectBuyerVideo(source, inputLimits, signal);
  let file = source;
  const speed = options.speed ?? 1;
  if (original.durationSeconds / speed > limits.maxVideoSeconds + 0.05)
    throw new Error("С такой скоростью видео превысит допустимую длительность.");
  if (soundtrack || options.frame || options.quarterTurn || speed !== 1) {
    const music =
      soundtrack && ("file" in soundtrack ? soundtrack.file : await loadGiftMedia(soundtrack.clip, "m4a", signal));
    const { mixGiftVideo } = await import("./mixGiftVideo");
    file = await mixGiftVideo(
      file,
      music,
      options.frame,
      options.volume ?? 1,
      signal,
      options.mixOriginal ?? false,
      speed,
      options.quarterTurn,
    );
  }
  const edited = file === source ? original : await inspectBuyerVideo(file, inputLimits, signal);
  const prepared = await compressBuyerVideo(file, edited, maxBytes, signal, progress);
  const metadata =
    prepared === file ? edited : await inspectBuyerVideo(prepared, { ...limits, maxVideoBytes: maxBytes }, signal);
  signal.throwIfAborted();
  return { source, file: prepared, metadata };
}
