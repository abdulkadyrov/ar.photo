import { expect, test } from "@playwright/test";
import jsQR from "jsqr";
import { createCanvas, loadImage } from "canvas";
const token = "ef".repeat(16);
test("each single gift layout prints the same persistent link without a video", async ({ page, baseURL }) => {
  await page.goto(baseURL!);
  for (const style of ["Kinder", "Coca-Cola", "Алёнка", "Готовый макет"]) {
    const png = await page.evaluate(
      async ({ style, token }) => {
        const modulePath = "/ar.photo/";
        const { renderGift } = await import(modulePath + "src/features/postcards/giftArtwork.ts");
        const file = new File([await (await fetch(modulePath + "demo/example.jpg")).blob()], "photo.jpg", {
          type: "image/jpeg",
        });
        const blob = await renderGift(file, style, { zoom: 1, x: 0.5, y: 0.5 }, token);
        return await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.readAsDataURL(blob);
        });
      },
      { style, token },
    );
    const img = await loadImage(png);
    expect(img.width).toBe(1200);
    expect(img.height).toBe(1800);
    const c = createCanvas(252, 252).getContext("2d");
    c.drawImage(img, -915, -1505);
    expect(jsQR(c.getImageData(0, 0, 252, 252).data, 252, 252)?.data).toBe(
      "https://khanzama.ru/ar.photo/card/" + token,
    );
  }
});
