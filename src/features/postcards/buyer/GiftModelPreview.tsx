import { useEffect, useRef, type RefObject } from "react";
import { drawGiftModel } from "../../admin/renderGiftMockup";
import type { GiftViewport } from "./postcardBuyerApi";

export function GiftModelPreview({
  artwork,
  video,
  viewport,
  format,
  widthMm,
}: {
  artwork: string;
  video: RefObject<HTMLVideoElement | null>;
  viewport: GiftViewport;
  format: string;
  widthMm?: number;
}) {
  const surface = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const player = video.current;
    const ctx = surface.current?.getContext("2d");
    if (!ctx || !player) return;
    const image = new Image();
    const texture = document.createElement("canvas");
    const paint = texture.getContext("2d");
    if (!paint) return;
    let frame = 0;
    function render() {
      cancelAnimationFrame(frame);
      if (!image.naturalWidth || !image.complete) return;
      const w = texture.width,
        h = texture.height;
      paint!.drawImage(image, 0, 0, w, h);
      if (player!.readyState >= 2 && player!.videoWidth) {
        const dw = viewport.width * w,
          dh = viewport.height * h;
        const scale = Math.max(dw / player!.videoWidth, dh / player!.videoHeight);
        const sw = dw / scale,
          sh = dh / scale;
        paint!.drawImage(
          player!,
          (player!.videoWidth - sw) / 2,
          (player!.videoHeight - sh) / 2,
          sw,
          sh,
          viewport.x * w,
          viewport.y * h,
          dw,
          dh,
        );
      }
      drawGiftModel(ctx!, texture, /cola|кола|бутыл/i.test(format) ? "bottle" : "box", w / h, widthMm || 80);
      if (!player!.paused && !player!.ended) frame = requestAnimationFrame(render);
    }
    image.onload = () => {
      const scale = Math.min(1, 900 / Math.max(image.naturalWidth, image.naturalHeight));
      texture.width = Math.max(1, Math.round(image.naturalWidth * scale));
      texture.height = Math.max(1, Math.round(image.naturalHeight * scale));
      render();
    };
    image.src = artwork;
    const events = ["loadeddata", "seeked", "play", "pause"];
    events.forEach((event) => player.addEventListener(event, render));
    return () => {
      image.onload = null;
      cancelAnimationFrame(frame);
      events.forEach((event) => player.removeEventListener(event, render));
    };
  }, [artwork, video, viewport, format, widthMm]);
  return (
    <canvas
      ref={surface}
      width={900}
      height={760}
      className="gift-model-surface"
      aria-label={`Предпросмотр подарка ${format}`}
    />
  );
}
