import { postcardQrDataUrl } from "./postcardPrint";

export type QrPlacement = { x: number; y: number; size: number };
export type GiftDimensions = { width: number; height: number };
// Position is a fraction of available travel. Size is a fraction of its allowed range.
export const defaultQr: QrPlacement = { x: 0.965, y: 0.975, size: 0.21 };
export const clampUnit = (value: number) => Math.min(1, Math.max(0, value));

export function giftDimensions(w: number, h: number): GiftDimensions {
  const scale = 1800 / Math.max(w, h);
  if (!(w > 0 && h > 0) || Math.max(w, h) / Math.min(w, h) > 10)
    throw new Error("Выберите изображение с соотношением сторон до 10:1.");
  return { width: Math.round(w * scale), height: Math.round(h * scale) };
}

export function qrRect({ width, height }: GiftDimensions, qr: QrPlacement) {
  const short = Math.min(width, height);
  const minimum = Math.max(96, short * 0.16);
  const maximum = Math.max(minimum * 1.35, short * 0.4);
  const size = Math.round(minimum + (maximum - minimum) * clampUnit(qr.size));
  return { x: Math.round((width - size) * clampUnit(qr.x)), y: Math.round((height - size) * clampUnit(qr.y)), size };
}

export async function renderGift(file: File, placement: QrPlacement, token: string) {
  const artwork = new Image();
  const url = URL.createObjectURL(file);
  try {
    artwork.src = url;
    const qr = new Image();
    qr.src = await postcardQrDataUrl(token);
    await Promise.all([artwork.decode(), qr.decode()]);
    const canvas = document.createElement("canvas");
    const { width, height } = giftDimensions(artwork.naturalWidth, artwork.naturalHeight);
    canvas.width = width;
    canvas.height = height;
    const c = canvas.getContext("2d");
    if (!c) throw new Error("Не удалось подготовить макет.");
    c.fillStyle = "#fff";
    c.fillRect(0, 0, width, height);
    c.imageSmoothingQuality = "high";
    c.drawImage(artwork, 0, 0, width, height);
    const { x, y, size } = qrRect({ width, height }, placement);
    c.imageSmoothingEnabled = false;
    c.drawImage(qr, x, y, size, size);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Не удалось сохранить изображение."))),
        "image/png",
      ),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
