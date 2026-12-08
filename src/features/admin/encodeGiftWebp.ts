export async function encodeGiftWebp(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  const native = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", quality));
  if (native?.type === "image/webp") return native;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Не удалось прочитать изображение.");
  const {default: encode} = await import("@jsquash/webp/encode.js");
  const buffer = await encode(context.getImageData(0, 0, canvas.width, canvas.height), {quality: quality * 100});
  return new Blob([buffer], {type:"image/webp"});
}
