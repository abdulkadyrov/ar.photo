import brandIcon from "../../shared/brand/khanzama-logo.svg";

async function image(url: string) {
  const value = new Image();
  value.crossOrigin = "anonymous";
  value.src = url;
  await value.decode();
  return value;
}
/** Keep the recognition image intact; branding and QR live in a separate margin. */
export async function createTrialPrint(markerUrl: string, qrSvg: string): Promise<Blob> {
  const qrUrl = URL.createObjectURL(new Blob([qrSvg], { type: "image/svg+xml" }));
  try {
    const [marker, logo, qr] = await Promise.all([image(markerUrl), image(brandIcon), image(qrUrl)]);
    const scale = Math.min(1, 2048 / Math.max(marker.naturalWidth, marker.naturalHeight));
    const photoWidth = Math.max(1, Math.round(marker.naturalWidth * scale));
    const photoHeight = Math.max(1, Math.round(marker.naturalHeight * scale));
    const width = Math.max(photoWidth, 720);
    const padding = Math.round(width * 0.035);
    const footer = Math.round(width * 0.2);
    const canvas = document.createElement("canvas");
    canvas.width = width + padding * 2;
    canvas.height = photoHeight + footer + padding * 2;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Не удалось подготовить фото для печати.");
    context.fillStyle = "#fffdf7";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(marker, padding + (width - photoWidth) / 2, padding, photoWidth, photoHeight);
    const y = photoHeight + padding * 1.5;
    const logoHeight = footer * 0.7;
    context.drawImage(logo, padding, y, logoHeight * 0.8, logoHeight);
    context.fillStyle = "#073f30";
    context.font = `600 ${Math.round(width * 0.037)}px sans-serif`;
    context.fillText("KHANZAMA · Демо", padding + logoHeight, y + logoHeight * 0.44);
    context.font = `${Math.round(width * 0.025)}px sans-serif`;
    context.fillText("Отсканируйте QR и наведите на фото", padding + logoHeight, y + logoHeight * 0.78, width * 0.62);
    const qrSize = footer * 0.9;
    context.drawImage(qr, canvas.width - padding - qrSize, y - footer * 0.08, qrSize, qrSize);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Не удалось сохранить изображение."))),
        "image/png",
      ),
    );
  } finally {
    URL.revokeObjectURL(qrUrl);
  }
}
