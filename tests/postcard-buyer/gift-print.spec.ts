import { expect, test } from "@playwright/test";
import jsQR from "jsqr";
import { createCanvas, loadImage } from "canvas";
import { PDFDocument } from "pdf-lib";

const token = "ef".repeat(16);
for (const [width, height] of [
  [1200, 1800],
  [1800, 1200],
]) {
  test(`full ${width}×${height} artwork with one movable QR and proportional PDF`, async ({ page, baseURL }) => {
    await page.goto(baseURL!);
    for (const placement of [
      { x: 0.965, y: 0.975, size: 0.21 },
      { x: 0, y: 0, size: 0 },
      { x: 1, y: 0, size: 1 },
    ]) {
      const result = await page.evaluate(
        async ({ width, height, token, placement }) => {
          const path = "/ar.photo/src/features/postcards/";
          const { renderGift, qrRect, giftDimensions } = await import(path + "giftArtwork.ts");
          const { readPrintPngSize, createPostcardPdf } = await import(path + "postcardPrint.ts");
          const source = document.createElement("canvas");
          source.width = width / 2;
          source.height = height / 2;
          const ctx = source.getContext("2d")!;
          ctx.fillStyle = "#784060";
          ctx.fillRect(0, 0, source.width, source.height);
          ctx.fillStyle = "#158484";
          ctx.fillRect(0, source.height - 15, source.width, 15);
          const original = await new Promise<Blob>((resolve) => source.toBlob((blob) => resolve(blob!)));
          const blob = await renderGift(new File([original], "sticker.png", { type: "image/png" }), placement, token);
          const dimensions = await readPrintPngSize(blob);
          const pdf = await createPostcardPdf("milka-gift", [{ publicToken: token, blob }], "photo", {
            giftArtwork: true,
            stickerWidthMm: 80,
          });
          const dataUrl = (blob: Blob) =>
            new Promise<string>((resolve) => {
              const f = new FileReader();
              f.onload = () => resolve(String(f.result));
              f.readAsDataURL(blob);
            });
          let rejected = false;
          try {
            giftDimensions(1101, 100);
          } catch {
            rejected = true;
          }
          return {
            png: await dataUrl(blob),
            pdf: await dataUrl(pdf),
            rect: qrRect(dimensions, placement),
            dimensions,
            rejected,
            extreme: giftDimensions(1000, 100),
          };
        },
        { width, height, token, placement },
      );
      expect(result.dimensions).toEqual({ width, height });
      expect(result.rejected).toBe(true);
      expect(result.extreme).toEqual({ width: 1800, height: 180 });
      const c = createCanvas(width, height).getContext("2d");
      c.drawImage(await loadImage(result.png), 0, 0);
      const { x, y, size } = result.rect;
      expect(jsQR(c.getImageData(x, y, size, size).data, size, size)?.data).toBe(
        "https://khanzama.ru/ar.photo/card/" + token,
      );
      expect([...c.getImageData(width / 2, height / 2, 1, 1).data]).toEqual([120, 64, 96, 255]);
      expect([...c.getImageData(width / 3, height - 1, 1, 1).data]).toEqual([21, 132, 132, 255]);
      // Mask the chosen QR and scan the remainder for an accidental second code.
      c.fillStyle = "#784060";
      c.fillRect(x, y, size, size);
      expect(jsQR(c.getImageData(0, 0, width, height).data, width, height)).toBeNull();
      const doc = await PDFDocument.load(result.pdf);
      expect((doc.getPage(0).getWidth() * 25.4) / 72).toBeCloseTo(80, 4);
      expect((doc.getPage(0).getHeight() * 25.4) / 72).toBeCloseTo((80 * height) / width, 4);
    }
  });
}
