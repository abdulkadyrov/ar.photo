import { expect, test } from "@playwright/test";

for (const width of [319, 390]) {
  test(`keeps the guest trial files through registration navigation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("./");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Подарки,\s*которые оживают/);
    await page.getByRole("link", { name: "Посмотреть пример", exact: true }).click();
    await page.getByRole("button", { name: "Смотреть видео", exact: true }).click();
    await expect(page.getByRole("button", { name: "Включить звук", exact: true })).toBeVisible({ timeout: 10000 });
    expect(await page.locator("video").evaluate((v: HTMLVideoElement) => v.paused && v.currentTime === 0)).toBe(true);
    await page.getByRole("button", { name: "Смотреть без звука" }).click();
    await expect.poll(() => page.locator("video").evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(2);
    await page.goto("./try");
    await page.getByLabel("Выбрать фотографию-маркер").setInputFiles("public/demo/example.jpg");
    await page.getByLabel("Выбрать видео", { exact: true }).setInputFiles("public/demo/example.mp4");
    await expect(page.getByTestId("video-media-picker").getByText("example.mp4", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Создать аккаунт и продолжить" }).click();
    await expect(page).toHaveURL(/register\?next=%2Ftry/);
    await page.goto("./try");
    await expect(page.getByTestId("marker-media-picker").getByText("example.jpg", { exact: true })).toBeVisible();
    await expect(page.getByTestId("video-media-picker").getByText("example.mp4", { exact: true })).toBeVisible();
  });
}
