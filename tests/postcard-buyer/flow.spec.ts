import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
const publicToken = "1234567890abcdef1234567890abcdef";
const slug = "abcdef".repeat(6);
const uploadId = "70000000-0000-4000-8000-000000000001";
const origin = process.env.POSTCARD_BUYER_TEST_ORIGIN ?? "http://127.0.0.1:4182";

async function mockBuyer(page: Page, initiallyPublished = false, giftFormat?: string) {
  await page.route(`${origin}/processed-postcard.mp4`, (route) =>
    route.fulfill({ status: 200, contentType: "video/mp4", body: readFileSync("test-assets/fixtures/h264-aac.mp4") }),
  );
  let state = initiallyPublished ? "published" : "available";
  let ownerToken: string | null = null;
  let mode = "frame";
  let uploads = 0;
  const snapshot = () => ({
    card: {
      publicToken,
      templateCode: giftFormat ? "milka-gift" : "eid",
      giftFormat,
      title: "Ид мубарак!",
      state,
      mode,
      frame: { x: 0.1, y: 0.285, width: 0.8, height: 0.46 },
      publicSlug: state === "published" ? slug : null,
    },
    limits: { maxVideoBytes: 104857600, maxVideoSeconds: 120 },
    owned: Boolean(ownerToken),
    jobs:
      state === "processing" || state === "ready"
        ? ["marker_analysis", "video_transcode", "video_inspection", "marker_compilation", "thumbnail_generation"].map(
            (stage) => ({
              stage,
              status: state === "ready" ? "succeeded" : "queued",
              progress: state === "ready" ? 100 : 0,
            }),
          )
        : [],
    previewImageUrl: `${origin}/ar.photo/${giftFormat ? "postcards/previews/gift-kinder.webp" : "postcards/eid-v1.webp"}`,
    videoPreviewUrl: state === "ready" || state === "published" ? `${origin}/processed-postcard.mp4` : null,
  });
  await page.route("https://postcard-api.test/functions/v1/postcard-buyer**", async (route) => {
    const headers = {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "POST, PUT, OPTIONS",
      "access-control-allow-headers": "apikey,content-type,x-postcard-edit-token",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (route.request().method() === "PUT") {
      expect(route.request().headers()["x-postcard-edit-token"]).toBe(ownerToken);
      expect(route.request().postDataBuffer()?.byteLength).toBeGreaterThan(1000);
      uploads++;
      await route.fulfill({ status: 200, headers, json: { uploaded: true } });
      return;
    }
    const body = route.request().postDataJSON();
    expect(body.publicToken).toBe(publicToken);
    if (body.action === "claim") {
      if (body.shopCode !== (giftFormat ? "" : "0042")) {
        await route.fulfill({ status: 403, headers, json: { code: "activation_failed" } });
        return;
      }
      expect(body.shopCode).toBe(giftFormat ? "" : "0042");
      expect(body.editToken).toMatch(/^[a-f0-9]{64}$/);
      ownerToken = body.editToken;
      state = "claimed";
    }
    if (body.action === "upload") {
      expect(body.video.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(body.marker).toBeUndefined();
      mode = body.mode;
      await route.fulfill({
        status: 200,
        headers,
        json: {
          uploadId,
          video: {
            signedUrl: `https://postcard-api.test/functions/v1/postcard-buyer/upload/${publicToken}/${uploadId}`,
            headers: { "x-postcard-edit-token": ownerToken },
          },
        },
      });
      return;
    }
    if (body.action === "completeUpload") {
      expect(uploads).toBe(1);
      state = "processing";
    }
    if (body.action === "state" && state === "processing") state = "ready";
    if (body.action === "publish") {
      expect(state).toBe("ready");
      state = "published";
    }
    await route.fulfill({ status: 200, headers, json: snapshot() });
  });
}

for (const width of [319, 390, 430, 1440]) {
  test(`activates, previews, uploads and explicitly publishes at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 319 ? 619 : width === 430 ? 932 : 1000 });
    await mockBuyer(page);
    await page.goto(`./card/${publicToken}`);
    await expect(page.getByRole("heading", { name: "Активируйте открытку" })).toBeVisible();
    await page.screenshot({ path: `artifacts/buyer-easy-20261127/buyer-${width}-activation.png`, fullPage: true });
    await expect(page.getByLabel("Код с вкладыша")).toBeInViewport();
    await page.getByLabel("Код с вкладыша").fill("123");
    await expect(page.getByRole("button", { name: "Активировать открытку", exact: true })).toBeDisabled();
    await page.getByLabel("Код с вкладыша").fill("9999");
    await page.getByRole("button", { name: "Активировать открытку", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Код не подошёл");
    await expect(page.getByLabel("Код с вкладыша")).toHaveValue("9999");
    if (width === 319) await page.screenshot({ path: "artifacts/buyer-easy-20261127/error-319.png", fullPage: true });
    await page.getByLabel("Код с вкладыша").fill("0042");
    await page.getByRole("button", { name: "Активировать открытку", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Добавьте своё видео" })).toBeVisible();
    if (width === 319) await page.screenshot({ path: "artifacts/buyer-easy-20261127/choose-319.png", fullPage: true });
    await page.getByLabel("Подтверждаю право добавить материалы в эту открытку").check();
    await page.getByLabel("Выбрать видео для открытки").setInputFiles("test-assets/fixtures/h264-aac.mp4");
    await page.getByRole("radio", { name: /На всю открытку/ }).check();
    await page.getByRole("radio", { name: /Внутри рамки/ }).check();
    await expect(page.getByRole("button", { name: "Загрузить видео", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Загрузить видео", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Готово к сохранению" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Сохранить открытку" })).toBeEnabled();
    await expect
      .poll(() =>
        page.locator(".postcard-buyer-preview video").evaluate((node) => {
          const video = node as HTMLVideoElement;
          return video.currentSrc.endsWith("/processed-postcard.mp4") && video.readyState >= 2 && video.videoWidth > 0;
        }),
      )
      .toBe(true);
    await page.locator(".postcard-buyer-preview video").evaluate(async (node) => {
      const video = node as HTMLVideoElement;
      video.muted = true;
      await video.play();
      await new Promise<void>((resolve) => video.addEventListener("timeupdate", () => resolve(), { once: true }));
      video.pause();
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: `artifacts/buyer-easy-20261127/buyer-${width}-ready.png`, fullPage: true });
    await page.getByRole("button", { name: "Сохранить открытку" }).click();
    await expect(page).toHaveURL(new RegExp(`/ar/${slug}$`));
    await page.goto(`./card/${publicToken}`);
    await expect(page).toHaveURL(new RegExp(`/ar/${slug}$`));
  });
}

test("an unowned published QR opens the existing viewer without registration", async ({ page }) => {
  await mockBuyer(page, true);
  await page.goto(`./card/${publicToken}`);
  await expect(page).toHaveURL(new RegExp(`/ar/${slug}$`));
});

test("cancelled browser Back preserves the exact buyer entry, File and placement for upload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBuyer(page);
  await page.addInitScript(
    ({ token }) => {
      if (location.pathname.endsWith(`/card/${token}`)) {
        history.replaceState({ idx: 0, key: "buyer-origin", usr: { from: "postcard" } }, "", "/ar.photo/privacy");
        history.pushState(
          { idx: 1, key: "buyer-draft", usr: { draft: true } },
          "",
          `/ar.photo/card/${token}?gift=1#preview`,
        );
      }
    },
    { token: publicToken },
  );
  await page.goto(`./card/${publicToken}`);
  await page.getByLabel("Код с вкладыша").fill("0042");
  await page.getByRole("button", { name: "Активировать открытку", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Добавьте своё видео" })).toBeVisible();
  await page.getByLabel("Подтверждаю право добавить материалы в эту открытку").check();
  const picker = page.getByLabel("Выбрать видео для открытки");
  await picker.setInputFiles("test-assets/fixtures/h264-aac.mp4");
  await expect(page.getByRole("button", { name: "Загрузить видео", exact: true })).toBeEnabled();
  await page.getByRole("radio", { name: /На всю открытку/ }).check();
  const dialogShown = new Promise<void>((resolve) =>
    page.once("dialog", async (dialog) => {
      expect(dialog.type()).toBe("confirm");
      expect(dialog.message()).toContain("Выбранное видео");
      await dialog.dismiss();
      resolve();
    }),
  );
  await page.evaluate(() => history.back());
  await Promise.race([
    dialogShown,
    new Promise((_, reject) => setTimeout(() => reject(new Error("No confirmation after browser Back")), 5000)),
  ]);
  await expect(page).toHaveURL(`${origin}/ar.photo/card/${publicToken}?gift=1#preview`);
  await expect(page.getByText(/h264-aac\.mp4/)).toBeVisible();
  await expect(page.getByRole("radio", { name: /На всю открытку/ })).toBeChecked();
  expect(await page.evaluate(() => history.state)).toEqual({ idx: 1, key: "buyer-draft", usr: { draft: true } });
  await page.getByRole("button", { name: "Загрузить видео", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Готово к сохранению" })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("button", { name: "Сохранить открытку" })).toBeEnabled();
});

test("replaces a video's soundtrack with audio from another clip before upload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBuyer(page);
  await page.goto(`./card/${publicToken}`);
  await page.getByLabel("Код с вкладыша").fill("0042");
  await page.getByRole("button", { name: "Активировать открытку", exact: true }).click();
  await page.getByLabel("Подтверждаю право добавить материалы в эту открытку").check();
  await page.getByText("Каталог видео, музыка и оформление", { exact: true }).click();
  await page.getByRole("button", { name: "Романтика", exact: true }).click();
  await expect(page.getByText("Тёплые пожелания", { exact: true })).toHaveCount(0);
  await page.getByLabel("Своя песня или звук из другого видео").setInputFiles("public/gift-media/moon.mp4");
  await page.getByLabel("Выбрать видео для открытки").setInputFiles("test-assets/fixtures/h264-aac.mp4");
  await expect(page.getByRole("button", { name: "Загрузить видео", exact: true })).toBeEnabled({ timeout: 30000 });
  await page.getByRole("button", { name: "Загрузить видео", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Готово к сохранению" })).toBeVisible({ timeout: 15000 });
});

test("keeps the catalog soundtrack and switches to the recipient's pictures", async ({ page }) => {
  await mockBuyer(page);
  await page.goto(`./card/${publicToken}`);
  await page.getByLabel("Код с вкладыша").fill("0042");
  await page.getByRole("button", { name: "Активировать открытку", exact: true }).click();
  await page.getByLabel("Подтверждаю право добавить материалы в эту открытку").check();
  await page.getByText("Каталог видео, музыка и оформление", { exact: true }).click();
  await page.getByRole("button", { name: "Романтика", exact: true }).click();
  await page.getByRole("button", { name: "Взять ролик", exact: true }).click();
  await page.getByLabel("Заменить видео, оставить звук").setInputFiles("test-assets/fixtures/h264-aac.mp4");
  await expect(page.getByText(/Звук: Звук предыдущего видео/)).toBeVisible();
  await page.getByRole("button", { name: "Популярное", exact: true }).click();
  await expect(page.getByText("Под луной", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Загрузить видео", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Готово к сохранению" })).toBeVisible({ timeout: 15000 });
});

test("keeps the printed Kinder format and restores the recipient's video and soundtrack independently", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBuyer(page, false, "Kinder");
  await page.goto(`./card/${publicToken}?format=Coca-Cola`);
  await expect(page.getByRole("heading", { level: 1, name: "Kinder", exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "Ваша печатная открытка" })).toHaveAttribute("src", /gift-kinder/);
  const marker = page.locator(".gift-recipient-marker-image");
  await expect
    .poll(() =>
      marker.evaluate((image: HTMLImageElement) => {
        const rect = image.getBoundingClientRect();
        return (
          image.naturalWidth > 0 && Math.abs(rect.width / rect.height - image.naturalWidth / image.naturalHeight) < 0.01
        );
      }),
    )
    .toBe(true);
  await expect(page.getByRole("region", {name:"Шаблоны видео"})).toHaveCount(0);
  await page.getByRole("button", { name: "Каталог", exact: true }).click();
  const card = page.getByRole("article", { name: "Тёплые пожелания", exact: true });
  await card.getByRole("button", { name: "Выбрать ролик Тёплые пожелания" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("Код с вкладыша")).toHaveCount(0);
  await page.getByRole("button", { name: "Добавить видео к подарку", exact: true }).click();
  await expect(page.getByRole("button", { name: "Продолжить в редакторе" })).toBeDisabled();
  await page.getByLabel("Подтверждаю право использовать эти материалы в подарке").check();
  await page.getByRole("button", { name: "Каталог", exact: true }).click();
  await expect(page.getByRole("button", { name: "Тёплые пожелания", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.screenshot({ path: testInfo.outputPath("recipient-choose.png"), fullPage: true });
  for (const width of [319, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const cover = page.locator(".gift-recipient-clips .gift-video-card").first();
    expect(await cover.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.height >= rect.width * 0.7 && el.parentElement!.clientHeight >= rect.height;
    })).toBe(true);
  }
  await page.getByRole("dialog").getByRole("button", { name: "Каталог" }).click();
  await page.getByRole("button", { name: "Продолжить в редакторе" }).click();
  await expect(page.getByRole("heading", { name: "Редактор", exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "Ваша печатная открытка" })).toHaveCount(0);
  await page.getByRole("button", { name: "Видео", exact: true }).click();
  await page.getByRole("button", { name: "Видео из библиотеки" }).click();
  await expect(page.getByRole("dialog",{name:"Каталог материалов"})).toBeVisible();
  await page.getByRole("button", { name: "Под луной", exact: true }).click();
  await page.getByRole("button", { name: "Вернуться в редактор" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Видео с устройства", exact: true }).click();
  await (await chooser).setFiles("test-assets/fixtures/h264-aac.mp4");
  const track = page.locator(".gift-recipient-track");
  await expect(track.nth(0)).toContainText("h264-aac.mp4");
  await expect(track.nth(1)).toContainText("Тёплые пожелания");
  await page.getByRole("button", { name: "Звук", exact: true }).click();
  await page.getByRole("button", { name: "Исходный звук" }).click();
  await expect(track.nth(1)).toContainText("h264-aac.mp4");
  await page.getByRole("button", { name: "Скорость", exact:true }).click();
  await page.getByRole("button", { name: "2×", exact:true }).click();
  await expect(page.getByRole("button", { name: "2×", exact:true })).toHaveAttribute("aria-pressed","true",{timeout:30000});
  await page.getByRole("button", { name: "Фото", exact: true }).click();
  await expect(page.locator(".gift-model-surface")).toBeVisible();
  await page.getByRole("button",{name:/Повернуть (горизонтально|вертикально)/}).click();
  await expect(page.locator(".gift-frame-window")).toHaveAttribute("data-turned","true",{timeout:30000});
  await page.getByRole("button", {name:"Приблизить предпросмотр"}).click();
  await expect(page.locator(".gift-frame-scene")).toHaveCSS("scale","1.25");
  await page.getByRole("button", {name:"Редактировать"}).click();
  await page.getByRole("button", {name:"Уменьшить видео"}).click();
  await expect(page.getByLabel("Ширина видео")).toHaveValue("0.8");
  await page.getByRole("button", {name:"Увеличить видео"}).click();
  await page.getByLabel("Переместить видео").press("ArrowLeft");
  await expect(page.locator(".gift-frame-film")).toHaveCSS("left", /px/);
  await page.getByLabel("Ширина видео").fill("0.52");
  await page.getByRole("button", {name:"Назад",exact:true}).click();
  await expect(page.getByLabel("Ширина видео")).toHaveValue("1");
  await page.getByRole("button", {name:"Вперёд",exact:true}).click();
  await expect(page.getByLabel("Ширина видео")).toHaveValue("0.52");
  for (const width of [319, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`recipient-editor-${width}.png`), fullPage: true });
  }
  await page.getByRole("button", { name: "Загрузить видео", exact: true }).click();
  await page.getByRole("button", { name: "Сохранить открытку", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/${slug}$`));
});
