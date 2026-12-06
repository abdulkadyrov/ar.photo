import { postcardQrDataUrl } from "./postcardPrint";

export const giftStyles = {
  Kinder: { paper: "#fffaf1", ink: "#cf381e", title: "Kinder", edge: "#e64d26" },
  "Coca-Cola": { paper: "#c82128", ink: "#ffffff", title: "Coca-Cola", edge: "#82151b" },
  Алёнка: { paper: "#f5dda5", ink: "#613520", title: "Алёнка", edge: "#a43827" },
  "Готовый макет": { paper: "#ffffff", ink: "#171717", title: "", edge: "#ffffff" },
};
export type GiftStyle = keyof typeof giftStyles;
export type Placement = { zoom: number; x: number; y: number };
export async function renderGift(file: File, style: GiftStyle, placement: Placement, token?: string) {
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 1800;
    const c = canvas.getContext("2d");
    if (!c) throw new Error("Не удалось подготовить макет.");
    const colors = giftStyles[style],
      ready = style === "Готовый макет";
    c.fillStyle = colors.paper;
    c.fillRect(0, 0, 1200, 1800);
    const w = ready ? 1200 : 996,
      h = ready ? 1800 : 720,
      left = ready ? 0 : 102,
      top = ready ? 0 : 459;
    const scale =
      (ready ? Math.min(w / image.width, h / image.height) : Math.max(w / image.width, h / image.height)) *
      placement.zoom;
    const iw = image.width * scale,
      ih = image.height * scale;
    c.save();
    c.beginPath();
    c.roundRect(left, top, w, h, ready ? 0 : 72);
    c.clip();
    c.drawImage(image, left + (w - iw) * placement.x, top + (h - ih) * placement.y, iw, ih);
    c.restore();
    if (!ready) {
      c.textAlign = "center";
      c.fillStyle = colors.ink;
      c.font = "bold italic 150px Georgia";
      c.fillText(colors.title, 600, 195, 1080);
      c.fillStyle = colors.edge;
      c.beginPath();
      c.moveTo(0, 1500);
      c.bezierCurveTo(340, 1350, 820, 1630, 1200, 1430);
      c.lineTo(1200, 1800);
      c.lineTo(0, 1800);
      c.fill();
      c.fillStyle = "#fff";
      c.font = "italic 62px Georgia";
      c.fillText("Специально для тебя", 435, 1650, 760);
    }
    c.fillStyle = "#fff";
    c.fillRect(915, 1505, 252, 252);
    if (token) {
      const qr = new Image();
      qr.src = await postcardQrDataUrl(token);
      await qr.decode();
      c.imageSmoothingEnabled = false;
      c.drawImage(qr, 915, 1505, 252, 252);
    } else {
      c.textAlign = "center";
      c.fillStyle = "#222";
      c.font = "bold 56px sans-serif";
      c.fillText("QR", 1041, 1645);
    }
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Не удалось сохранить изображение."))), "image/png"),
    );
  } finally {
    image.close();
  }
}
