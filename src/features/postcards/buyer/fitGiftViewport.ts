import { defaultGiftViewport, type BuyerVideoMetadata, type GiftViewport } from "./postcardBuyerApi";

export async function fitGiftViewport(
  frame: GiftViewport,
  artwork: string | null | undefined,
  video: { width: number; height: number },
) {
  if (!artwork) return frame;
  const photo = new Image();
  photo.src = artwork;
  await photo.decode();
  const scale = Math.min(
    (frame.width * photo.naturalWidth) / video.width,
    (frame.height * photo.naturalHeight) / video.height,
  );
  const width = Math.min(frame.width, (video.width * scale) / photo.naturalWidth);
  const height = Math.min(frame.height, (video.height * scale) / photo.naturalHeight);
  return { x: frame.x + (frame.width - width) / 2, y: frame.y + (frame.height - height) / 2, width, height };
}

type Movie = { file: File; metadata: BuyerVideoMetadata };
const rendered = new WeakMap<File, { key: string; movie: Movie }>();

export async function placeGiftVideo(
  movie: Movie,
  frame: GiftViewport,
  artwork: string | null | undefined,
  limits: { maxVideoBytes: number; maxVideoSeconds: number },
  signal: AbortSignal,
) {
  if (frame.x >= 0 && frame.y >= 0 && frame.x + frame.width <= 1 && frame.y + frame.height <= 1) {
    return {
      ...movie,
      metadata: { ...movie.metadata, viewport: await fitGiftViewport(frame, artwork, movie.metadata) },
    };
  }
  if (!artwork) throw new Error("Для кадрирования нужен макет подарка.");
  const key = JSON.stringify([frame, artwork]);
  const cached = rendered.get(movie.file);
  if (cached?.key === key) return cached.movie;
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = artwork;
  await image.decode();
  signal.throwIfAborted();
  const [{ mixGiftVideo }, { prepareGiftVideo }] = await Promise.all([
    import("./mixGiftVideo"),
    import("./prepareGiftVideo"),
  ]);
  const cropped = await mixGiftVideo(movie.file, undefined, undefined, 1, signal, true, 1, false, {
    image,
    viewport: frame,
  });
  const prepared = await prepareGiftVideo(cropped, undefined, limits, signal, () => {});
  const result = { file: prepared.file, metadata: { ...prepared.metadata, viewport: defaultGiftViewport } };
  rendered.set(movie.file, { key, movie: result });
  return result;
}
