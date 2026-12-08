import type { GiftViewport } from "./postcardBuyerApi";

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
