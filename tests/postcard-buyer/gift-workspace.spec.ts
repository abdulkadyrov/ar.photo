import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createCanvas } from "canvas";

const api = "https://postcard-api.test";
const uuid = (n: number) => "11111111-1111-4111-8111-" + String(n).padStart(12, "0");
const account = uuid(1),
  cardId = uuid(2),
  order = uuid(3),
  marker = uuid(4),
  shop = uuid(5);
const token = "ab".repeat(16);
const now = "2026-12-01T12:00:00Z";
const kinder = {
  format: "Kinder",
  title: "Именной Kinder",
  category: "Шоколад",
  featured: true,
  cover: "gift-catalog/kinder-cover.webp",
  version: 1,
};
const materials = {
  reference: "gift-catalog/kinder-reference.webp",
  mockup: "gift-catalog/kinder-mockup.webp",
  prompt: "Подготовьте наклейку",
  version: 1,
};

async function authenticated(page: Page) {
  const user = {
    id: uuid(8),
    aud: "authenticated",
    role: "authenticated",
    email: "studio@example.test",
    user_metadata: { material_rights_version: "rights-v1" },
    app_metadata: {},
    created_at: now,
  };
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const jwt =
    [
      { alg: "HS256", typ: "JWT" },
      { sub: user.id, role: "authenticated", exp },
    ]
      .map((v) => Buffer.from(JSON.stringify(v)).toString("base64url"))
      .join(".") + ".fixture";
  await page.addInitScript((session) => localStorage.setItem("sb-postcard-api-auth-token", JSON.stringify(session)), {
    access_token: jwt,
    refresh_token: "fixture",
    expires_in: 3600,
    expires_at: exp,
    token_type: "bearer",
    user,
  });
}

function entitlements(used: number) {
  return {
    accountId: account,
    accountName: "Студия",
    accountStatus: "active",
    memberRole: "owner",
    canWrite: true,
    permissions: Object.fromEntries(
      ["upload", "edit", "publish", "delete", "analytics", "manage_groups", "manage_team"].map((k) => [k, true]),
    ),
    plan: { id: uuid(9), code: "gift", name: "Подарки", description: null },
    subscription: { status: "active", startsAt: now, expiresAt: null, gracePeriodEndsAt: null },
    limits: {
      arItems: 3,
      groups: null,
      projects: null,
      videoDurationSeconds: 120,
      maxVideoBytes: 104857600,
      storageBytes: null,
      teamMembers: null,
    },
    usage: { arItems: used, groups: 0, projects: 0, storageBytes: 0, teamMembers: 1, pendingInvitations: 0 },
  };
}

async function giftApi(page: Page, alreadyPrinted: boolean, markerWidth = 1800) {
  const state = { batches: Number(alreadyPrinted), attachments: Number(alreadyPrinted), puts: 0 };
  let videoState = "available";
  const uploadBodies: Buffer[] = [];
  const batch = {
    account_id: account,
    id: order,
    template_code: "milka-gift",
    name: "Именной Kinder",
    product_type: "Именной подарок · Kinder",
    quantity: 1,
    request_id: uuid(10),
    created_at: now,
  };
  const sample = createCanvas(markerWidth, Math.round(markerWidth * 635 / 1200));
  const ctx = sample.getContext("2d");
  ctx.scale(sample.width / 1200, sample.height / 635);
  ctx.fillStyle = "#fff4db"; ctx.fillRect(0,0,sample.width,sample.height);
  ctx.fillStyle = "#9c3428"; ctx.fillRect(0,500,1200,135);
  ctx.font = "76px serif"; ctx.fillText("Именной подарок",40,110);
  const canonical = sample.toBuffer("image/png");
  const writes: string[] = [];
  await page.route(api + "/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      name = url.pathname.split("/").pop();
    const json = (body: unknown) => route.fulfill({ json: body });
    if (req.method() === "OPTIONS")
      return route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "GET,POST,PUT,OPTIONS",
        },
      });
    if (url.pathname.includes("/functions/v1/postcard-buyer")) {
      if (req.method() === "PUT") {
        state.puts++;
        const body = req.postDataBuffer();
        expect(body).not.toBeNull();
        uploadBodies.push(body!);
        return route.fulfill({ status: !alreadyPrinted && state.puts === 1 ? 503 : 200, json: {} });
      }
      const data = req.postDataJSON();
      writes.push(data.action);
      expect(data.publicToken).toBe(token);
      if (data.action === "claim") {
        expect(data.shopCode).toBe("");
        videoState = "claimed";
      }
      if (data.action === "upload") {
        expect(data.mode).toBe("full");
        expect(data.video.viewport.width).toBeGreaterThan(0);
        return json({
          uploadId: uuid(7),
          video: { signedUrl: api + "/functions/v1/postcard-buyer/upload/" + token + "/" + uuid(7) },
        });
      }
      if (data.action === "completeUpload") videoState = "processing";
      return json({
        card: {
          publicToken: token,
          giftFormat: "Kinder",
          templateCode: "milka-gift",
          title: "Kinder",
          state: videoState,
          mode: "full",
          frame: { x: 0, y: 0, width: 1, height: 1 },
        },
        limits: { maxVideoBytes: 104857600, maxVideoSeconds: 120 },
        owned: videoState !== "available",
        jobs: [],
      });
    }
    if (url.pathname.includes("/storage/v1/object/sign/")) {
      if (url.pathname.includes("videos-private")) {
        if (req.method() === "POST") return json({signedURL:"/object/sign/videos-private/final.mp4?token=fixture"});
        return route.fulfill({ contentType:"video/mp4", body:readFileSync("test-assets/fixtures/h264-aac.mp4") });
      }
      if (req.method() === "POST") return json({ signedURL: "/object/sign/markers-private/final.png?token=fixture" });
      return route.fulfill({ contentType: "image/png", body: canonical });
    }
    switch (name) {
      case "profiles":
        return json({ account_id: account, is_active: true });
      case "get_admin_access":
        return json({ isSuperadmin: false, mfaVerified: false });
      case "get_account_entitlements":
        return json(entitlements(state.attachments));
      case "gift_library_groups":
      case "gift_library":
        return json([]);
      case "gift_catalog_list":
        return json([kinder]);
      case "gift_catalog_materials":
        return json(materials);
      case "postcard_batches":
        return json(url.searchParams.has("id") ? batch : state.batches ? [batch] : []);
      case "postcard_create_shop":
        return json({ id: shop, account_id: account, name: "Подарки", address: "", created_at: now });
      case "gift_create_product_batch":
        state.batches++;
        return json(batch);
      case "postcard_cards":
        return json([
          {
            id: cardId,
            account_id: account,
            batch_id: order,
            ordinal: 1,
            public_token: token,
            shop_id: shop,
            print_marker_asset_id: state.attachments ? marker : null,
            sold_at: null,
            activated_at: videoState === "available" ? null : now,
            ar_item_id: state.attachments ? uuid(13) : null,
            created_at: now,
          },
        ]);
      case "postcard_prepare_batch":
        return json({ project_id: uuid(6), group_id: uuid(12) });
      // Simulate a deduplicated marker upload; the credit-bearing attach call still runs.
      case "begin_media_upload":
        return json({ status: "finalized", asset_id: marker });
      case "ar_items":
        return json({video_asset_id: uuid(44), status: "processing"});
      case "media_assets":
        if (url.searchParams.get("id") === "eq." + uuid(44)) return json({id:uuid(44), storage_bucket:"videos-private", storage_path:"final.mp4"});
        return json({ id: marker, storage_bucket: "markers-private", storage_path: "final.png" });
      case "postcard_attach_print_marker":
        state.attachments++;
        return json({});
      case "postcard_get_shop_code":
        return json("0042");
      default:
        return route.fulfill({ status: 404, json: { error: "Unhandled endpoint " + name } });
    }
  });
  return { state, uploadBodies, writes };
}

test("partner keeps the selected soundtrack and retries video on the same printed gift", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 319, height: 760 });
  await authenticated(page);
  // An unsupported print size must never put the video form into retry mode.
  const { state, uploadBodies, writes } = await giftApi(page, false, 1200);
  await page.goto("./gifts");
  await page.getByRole("searchbox", { name: "Найти подарок" }).fill("Kinder");
  await page.getByRole("link", { name: kinder.title, exact: true }).click();
  const tip = page.getByRole("complementary", { name: "Подсказка редактора" });
  await expect(tip).toHaveAttribute("data-guide-target", "ref");
  const artwork = page.locator(".gift-artboard");
  const tools = page.getByRole("region", { name: "Инструменты оформления" });
  const imageBox = await artwork.boundingBox();
  const toolbarBox = await tools.boundingBox();
  expect(toolbarBox!.y).toBeGreaterThanOrEqual(imageBox!.y + imageBox!.height - 1);
  await tip.getByRole("button", { name: "Далее" }).click();
  await expect(tip).toHaveAttribute("data-guide-target", "prompt");
  await tip.getByRole("button", { name: "Скрыть подсказки" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Как пользоваться" })).toBeVisible();
  await expect(tip).toHaveCount(0);
  await page.getByRole("button", { name: "Как пользоваться" }).click();
  await expect(tip).toHaveAttribute("data-guide-target", "ref");
  await tip.getByRole("button", { name: "Скрыть подсказки" }).click();
  await page.getByText("Выбрать изображение",{exact:true}).click();
  await expect(page.getByRole("alert")).toContainText("подтвердите право");
  await expect(page.locator("#gift-image-file")).toBeDisabled();
  await page.getByRole("checkbox", { name: /Подтверждаю право/ }).check();
  await page.locator('input[type=file][accept*="image"]').setInputFiles("public/gift-catalog/kinder-reference.webp");
  await page.getByRole("button", { name: "Сохранить наклейку с QR" }).click();
  await expect(page.getByRole("button", { name: "Повторить подготовку PDF" })).toBeVisible();
  await page.getByText("Добавить видео сейчас", { exact: true }).click();
  await page.getByRole("checkbox", { name: /Подтверждаю право/ }).check();

  await page.getByRole("button", { name: "Тёплые пожелания", exact: true }).click();
  await page.getByRole("button", { name: "Продолжить в редакторе" }).click();
  await page.getByRole("button", { name: "Видео", exact:true }).click();
  const file = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Видео с устройства" }).click();
  await (await file).setFiles("test-assets/fixtures/h264-aac.mp4");
  const tracks = page.locator(".gift-recipient-track");
  await expect(tracks.nth(0)).toContainText("h264-aac.mp4");
  await expect(tracks.nth(1)).toContainText("Тёплые пожелания");
  expect(state.batches).toBe(1);
  expect(state.attachments).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("partner-editor-319.png"), fullPage: true });
  await page.getByRole("button", { name: "Загрузить видео", exact: true }).click();
  await page.getByRole("button", { name: "Повторить загрузку видео" }).click();
  await expect(page.getByRole("heading", { name: "Готовая наклейка" })).toBeVisible();
  await expect(page.getByText("Остаток пакета: 2")).toBeVisible();
  expect(state.batches).toBe(1);
  expect(state.attachments).toBe(1);
  expect(state.puts).toBe(2);
  expect(uploadBodies[1].equals(uploadBodies[0])).toBe(true);
  expect(uploadBodies[1].equals(readFileSync("test-assets/fixtures/h264-aac.mp4"))).toBe(false);
  expect(writes.filter((action) => action === "completeUpload")).toHaveLength(1);
  await reviewAndReturn(page);
  await page.getByRole("link", { name: "Вернуться в каталог" }).click();
  await expect(page.getByRole("searchbox", { name: "Найти подарок" })).toHaveValue("Kinder");
});

test("partner adds a whole catalog video to a previously printed gift", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await authenticated(page);
  const { state, uploadBodies } = await giftApi(page, true);
  await page.goto("./gifts?order=" + order);
  await expect(page.getByRole("heading", { name: "Готовая наклейка" })).toBeVisible();
  await page.getByRole("button", { name: "Добавить видео сейчас" }).click();

  const rotate = page.getByRole("button", { name: /^Повернуть / });
  await rotate.click();
  await expect(rotate).toHaveAttribute("aria-pressed","true");
  await page.getByRole("button", {name:"Развернуть предпросмотр",exact:true}).click();
  const fullscreen = page.getByRole("dialog",{name:"Предпросмотр подарка"});
  await expect(fullscreen).toBeVisible();
  expect(await fullscreen.boundingBox()).toMatchObject({x:0,y:0,width:390,height:844});
  expect((await fullscreen.locator(".gift-frame-window").boundingBox())?.height).toBe(844);
  const scene = fullscreen.locator(".gift-frame-scene");
  const centered = await scene.boundingBox();
  expect(centered!.x).toBeCloseTo(0);
  expect(centered!.y).toBeCloseTo(0);
  await page.mouse.move(160,280);
  await page.mouse.down();
  await page.mouse.move(210,315);
  await page.mouse.up();
  await expect.poll(async () => Math.round((await scene.boundingBox())!.x)).toBe(50);
  await fullscreen.getByRole("button",{name:/^Повернуть /}).click();
  await fullscreen.getByRole("button",{name:"Свернуть предпросмотр"}).click();
  await page.getByRole("checkbox", { name: /Подтверждаю право/ }).check();
  await expect(page.getByRole("region",{name:"Шаблоны видео"})).toBeVisible();
  await page.getByRole("button", { name: "Под луной", exact: true }).click();
  await expect(page.getByRole("region",{name:"Шаблоны видео"})).toBeVisible();
  await page.setViewportSize({width:389,height:604});
  const actions = page.locator(".gift-action-strip > button");
  const tops = await actions.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top));
  expect(tops).toHaveLength(4);
  expect(new Set(tops).size).toBe(2);
  const handle = page.getByRole("button", {name:"Свернуть панель предпросмотра"});
  const grip = (await handle.boundingBox())!;
  await page.mouse.move(grip.x+12,grip.y+10);
  await page.mouse.down();
  await page.mouse.move(grip.x+12,grip.y+84,{steps:5});
  await page.mouse.up();
  await expect(actions.first()).toBeHidden();
  await page.getByRole("button", {name:"Развернуть предпросмотр",exact:true}).click();
  await expect(actions.first()).toBeVisible();
  await handle.click();
  await expect(actions.first()).toBeHidden();
  const folded = (await page.getByRole("button",{name:"Развернуть предпросмотр",exact:true}).boundingBox())!;
  const touch = await page.context().newCDPSession(page);
  const x = folded.x + folded.width / 2;
  await touch.send("Input.dispatchTouchEvent", {type:"touchStart",touchPoints:[{x,y:folded.y+12}]});
  await touch.send("Input.dispatchTouchEvent", {type:"touchMove",touchPoints:[{x,y:folded.y-48}]});
  await touch.send("Input.dispatchTouchEvent", {type:"touchEnd",touchPoints:[]});
  await handle.click();
  const pick = page.getByRole("button",{name:"Выбрать ролик Тёплые пожелания"});
  await pick.click();
  await expect(page.getByRole("button",{name:"Пауза",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Пауза",exact:true}).click();
  const permission = page.getByRole("checkbox",{name:/Подтверждаю право/});
  await permission.uncheck();
  await expect(page.getByRole("region",{name:"Шаблоны видео"})).toBeVisible();
  await permission.check();
  await page.getByRole("button",{name:"Под луной",exact:true}).click();
  await expect(actions.first()).toBeVisible();
  await page.screenshot({fullPage:true, path:test.info().outputPath("partner-actions-389.png")});
  await page.getByRole("button", { name: "Продолжить в редакторе" }).click();
  await expect(page.locator(".gift-recipient-track").nth(1)).toContainText("Под луной");
  await page.getByRole("button", { name: "Загрузить видео", exact: true }).click();
  await expect(page.getByRole("button", { name: "Проверить видео и опубликовать" })).toBeVisible();
  await expect(page.getByText("Остаток пакета: 2")).toBeVisible();
  expect(state).toEqual({ batches: 1, attachments: 1, puts: 1 });
  expect(uploadBodies[0].equals(readFileSync("public/gift-media/moon.mp4"))).toBe(true);
  await page.getByRole("button", {name:"Предпросмотр подарка", exact:true}).click();
  await page.getByRole("button", {name:"Развернуть предпросмотр"}).click();
  const expanded = page.getByRole("dialog",{name:"Предпросмотр подарка"});
  await expect(expanded.getByLabel("Предпросмотр монтажа")).toHaveAttribute("src",/final.mp4/);
  await expanded.getByRole("button",{name:"Свернуть предпросмотр"}).click();
  await reviewAndReturn(page);
});

test("partner moves a video beyond the photograph and uploads the cropped result", async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 379, height: 604 });
  await authenticated(page);
  const { uploadBodies } = await giftApi(page, true);
  await page.goto("./gifts?order=" + order);
  await page.getByRole("button", { name: "Добавить видео сейчас" }).click();
  await page.getByRole("checkbox", { name: /Подтверждаю право/ }).check();
  await page.getByRole("button", { name: "Под луной", exact: true }).click();
  await page.getByRole("button", { name: "Продолжить в редакторе" }).click();
  await page.getByRole("button", { name: "Редактировать", exact: true }).click();
  const layer = page.getByRole("button", { name: "Переместить видео" });
  await layer.scrollIntoViewIfNeeded();
  const rect = (await page.locator(".gift-frame-board[data-adjusting=true]").boundingBox())!;
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", offsets: number[]) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: offsets.map((dx,id) => ({x:x+dx,y,id})) });
  await touch("touchStart", [-12,12]);
  await touch("touchMove", [-24,24]);
  await expect.poll(async () => Number(await page.getByLabel("Ширина видео").inputValue())).toBeCloseTo(2,1);
  await touch("touchMove", [-18,18]);
  await expect.poll(async () => Number(await page.getByLabel("Ширина видео").inputValue())).toBeCloseTo(1.5,1);
  await touch("touchEnd", []);
  const left = () => page.locator(".gift-frame-film").evaluate(el=>parseFloat((el as HTMLElement).style.left));
  const old = await left();
  await touch("touchStart", [0]);
  await touch("touchMove", [-28]);
  await expect.poll(left).toBeLessThan(old);
  await touch("touchEnd", []);
  expect(await left()).toBeLessThan(old);
  await page.getByRole("button", { name: "Готово", exact: true }).click();
  await page.getByRole("button", { name: "Загрузить видео", exact: true }).click();
  await expect(page.getByRole("button", { name: "Проверить видео и опубликовать" })).toBeVisible({timeout:60000});
  expect(uploadBodies).toHaveLength(1);
  expect(uploadBodies[0].equals(readFileSync("public/gift-media/moon.mp4"))).toBe(false);
});

async function reviewAndReturn(page: Page) {
  const original = page.url();
  await page.getByRole("button", { name: "Проверить видео и опубликовать" }).click();
  await expect(page).toHaveURL(new RegExp("/card/" + token + "$"));
  const back = page.getByRole("link", { name: "Вернуться к наклейке" });
  await expect(back).toHaveAttribute("href", new RegExp("order=" + order));
  await back.click();
  await expect(page).toHaveURL(original);
  await expect(page.getByRole("heading", { name: "Готовая наклейка" })).toBeVisible();
}

async function adminAccessApi(page: Page) {
  await authenticated(page);
  await page.route(api + "/rest/v1/rpc/**", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop();
    const json = (body: unknown) => route.fulfill({ json: body });
    switch (name) {
      case "get_admin_access":
        return json({ isSuperadmin: true, mfaVerified: true });
      case "admin_get_overview":
        return json({
          accounts: { total: 1, active: 1, suspended: 0 },
          users: { total: 1, active: 1 },
          subscriptions: { active: 1, attention: 0 },
          storageBytes: 0,
          arItems: 0,
          publishedItems: 0,
          failedJobs: 0,
        });
      case "admin_list_accounts":
      case "admin_get_processing_errors":
      case "admin_get_audit_logs":
        return json({ total: 0, items: [] });
      case "admin_get_system_settings":
      case "admin_list_plans":
        return json([]);
      default:
        return route.fallback();
    }
  });
}

test("administrator adds four images, edits, cancels deletion and removes one catalog entry", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });

  type Product = typeof kinder & { categoryCover?: string };
  const products: Product[] = [kinder];
  const files: Map<string, typeof materials> = new Map([[kinder.format, materials]]);
  test.setTimeout(60_000);
  let deletes = 0;
  await page.route(api + "/**", async (route) => {
    const req = route.request(),
      name = new URL(req.url()).pathname.split("/").pop();
    const json = (data: unknown) => route.fulfill({ json: data });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204 });
    switch (name) {
      case "gift_catalog_list":
        return json(products);
      case "gift_catalog_materials":
        return json(files.get(req.postDataJSON().p_format));
      case "admin_save_gift_catalog": {
        const d = req.postDataJSON(),
          index = products.findIndex((p) => p.format === d.p_format);
        expect(d.p_version).toBe(index === -1 ? 0 : products[index].version);
        for (const field of ["p_reference", "p_mockup", "p_cover", "p_category_cover"])
          expect(d[field]).toMatch(/^data:image\/webp;base64,/);
        const version = d.p_version + 1;
        const next = {
          format: d.p_format,
          category: d.p_category,
          title: d.p_title,
          featured: d.p_featured,
          cover: d.p_cover,
          categoryCover: d.p_category_cover,
          version,
        };
        if (index < 0) products.push(next);
        else products[index] = next;
        files.set(d.p_format, { reference: d.p_reference, mockup: d.p_mockup, prompt: d.p_prompt, version });
        return json(true);
      }
      case "admin_delete_gift_catalog": {
        const data = req.postDataJSON();
        expect(data).toEqual({ p_format: products.find(p => p.title === "Плитка с именем")!.format, p_version: 2 });
        products.splice(
          products.findIndex((p) => p.format === data.p_format),
          1,
        );
        deletes++;
        return json(true);
      }
      default:
        return route.fallback();
    }
  });
  await adminAccessApi(page);
  await page.goto("./admin?section=gifts");
  await page.getByRole("button", { name: "Добавить карточку" }).click();

  await page.getByLabel("Название товара").fill("Подарочная плитка");
  await page.getByRole("button",{name:"+ Новая группа"}).click();
  await page.getByLabel("Название новой группы").fill("Шоколад");
  await page.screenshot({path:testInfo.outputPath("compact-gift-card.png")});
  await page.getByText("Инструкция партнёру",{exact:true}).click();
  await page.getByLabel("Промпт для партнёра").fill("Сохраните формат наклейки");
  await page.getByRole("button",{name:"Макет",exact:true}).click();
  for (const [label, asset] of [
    ["Референс наклейки", "reference"],
    ["Мокап готового подарка", "mockup"],
    ["Обложка товара", "cover"],
    ["Обложка категории", "category"],
  ]) {
    if (asset === "cover") await page.getByRole("button",{name:"Обложки",exact:true}).click();
    await page.getByLabel(label, { exact: true }).setInputFiles("public/gift-catalog/kinder-" + asset + ".webp");
    await expect(page.locator(".admin-gift-form fieldset")).toBeEnabled();
  }
  const mockup = page.getByAltText("Мокап готового подарка", { exact: true });
  await page.getByRole("button",{name:"Макет",exact:true}).click();
  const manual = await mockup.getAttribute("src");
  await page.getByLabel("Ширина наклейки, мм").fill("110");
  await page.getByRole("button", { name: "Создать 3D-мокап" }).click();
  await expect(mockup).not.toHaveAttribute("src", manual!);
  await expect(mockup).toHaveAttribute("src", /^data:image\/webp;base64,/);
  const box = await mockup.getAttribute("src");
  await page.getByLabel("Форма упаковки").selectOption("bottle");
  await page.getByRole("button", { name: "Создать 3D-мокап" }).click();
  await expect(mockup).not.toHaveAttribute("src", box!);
  const bottle = await mockup.getAttribute("src");
  const coverImage = page
    .locator(".admin-gift-image-card")
    .filter({ has: page.getByLabel("Обложка товара", { exact: true }) })
    .locator("img");
  await page.getByRole("button",{name:"Обложки",exact:true}).click();
  const oldCover = await coverImage.getAttribute("src");
  await page.getByRole("button", { name: "Взять из мокапа" }).click();
  await expect(coverImage).not.toHaveAttribute("src", oldCover!);
  await page.getByRole("button", { name: "Сохранить карточку" }).click();
  await page.getByRole("button", { name: "Редактировать Подарочная плитка" }).click();
  await expect(page.getByRole("button",{name:"Шоколад",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(mockup).toHaveAttribute("src", bottle!);
  await expect(page.getByLabel("Промпт для партнёра")).toHaveValue("Сохраните формат наклейки");
  await page.getByLabel("Название товара").fill("Плитка с именем");
  await page.getByRole("button", { name: "Сохранить карточку" }).click();
  await page.getByLabel("Поиск по каталогу").fill("Плитка");
  await expect(page.getByRole("heading", { name: kinder.title })).toHaveCount(0);
  const remove = page.getByRole("button", { name: "Удалить Плитка с именем" });
  await remove.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Отмена" }).click();
  expect(deletes).toBe(0);
  await remove.click();
  await expect(dialog).toContainText("QR");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("admin-confirm-390.png") });
  await dialog.getByRole("button", { name: "Удалить карточку" }).click();
  await expect(remove).toHaveCount(0);
  expect(deletes).toBe(1);
  await page.getByLabel("Поиск по каталогу").fill("");
  await expect(page.getByRole("heading", { name: kinder.title })).toBeVisible();
});

async function checkGiftVideoGrid(page: Page, title: string) {
  const skipGuide = page.getByRole("button", { name: "Скрыть подсказки" });
  if (await skipGuide.isVisible()) await skipGuide.click();
  const card = page.getByRole("article", { name: title, exact: true });
  const previews = page.getByRole("region", { name: "Шаблоны видео" }).locator(".gift-video-card");
  const bounds = await previews.evaluateAll(nodes => nodes.slice(0, 2).map(node => {
    const { top, right, width, height } = node.getBoundingClientRect();
    return { top, right, width, height };
  }));
  expect(bounds).toHaveLength(2);
  expect(bounds[0].top).toBeCloseTo(bounds[1].top, 0);
  expect(bounds[0].width).toBeCloseTo(bounds[1].width, 0);
  expect(bounds[0].width / bounds[0].height).toBeCloseTo(4 / 3, 1);
  expect(bounds[1].right).toBeLessThanOrEqual(page.viewportSize()!.width);
  await card.getByRole("button", { name: /Открыть полностью/ }).click();
  const dialog = card.getByRole("dialog", {name:title});
  await expect(dialog).toBeVisible();
  expect(await dialog.boundingBox()).toMatchObject({ x:0, y:0, ...page.viewportSize() });
  await dialog.getByRole("button", {name:"Закрыть полный экран"}).click();
  await expect(card.getByRole("button", { name: "Выбрать ролик " + title })).toBeVisible();
  await page.getByRole("region", { name: "Шаблоны видео" }).screenshot({
    path: test.info().outputPath("gift-clip-picker-" + page.viewportSize()!.width + ".png"),
  });
}

async function checkVideoCard(card: Locator) {
  await card.scrollIntoViewIfNeeded();
  const video = card.locator("video:visible");
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) =>
    el.paused && el.readyState >= 2 && el.currentTime > 0 && el.videoWidth > 0,
  )).toBe(true);
  await card.getByRole("button", { name: /Воспроизвести|Посмотреть/ }).click();
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) =>
    !el.paused && !el.muted && el.currentTime > 0,
  )).toBe(true);
  await card.getByRole("button", { name: /Открыть полностью/ }).click();
  const close = card.page().getByRole("button", { name: "Закрыть полный экран" });
  await expect(close).toBeVisible();
  await close.click();
  await expect(close).toBeHidden();
}

test("administrator uploads video and music for partner and anonymous recipient composition", async ({
  page: admin,
  browser,
  baseURL,
}) => {
  test.setTimeout(60_000);
  const titleVideo = "Студийный ролик";
  const titleAudio = "Студийная музыка";
  const rows: { id: string; kind: "video" | "audio"; path: string; title: string }[] = [];
  const files = new Map<string, { bytes: Buffer; type: string }>();
  async function libraryApi(page: Page, adminWrite = false) {
    await page.route(api + "/rest/v1/gift_library**", async (route) => {
      const req = route.request();
      if (new URL(req.url()).pathname.endsWith("/gift_library_groups")) {
        return route.fulfill({ json: [{ id: "a755f3a2-63ab-49e5-8c0a-64efdd662197", name: "Праздники" }] });
      }
      if (req.method() === "POST") {
        expect(adminWrite).toBe(true);
        const row = req.postDataJSON();
        expect(files.has(row.path)).toBe(true);
        if (row.kind === "video") expect(row.group_id).toBe("a755f3a2-63ab-49e5-8c0a-64efdd662197");
        rows.push(row);
        return route.fulfill({ status: 201, json: row });
      }
      if (req.method() === "PATCH") {
        expect(adminWrite).toBe(true);
        const ids = new URL(req.url()).searchParams.get("id")!;
        const moved = rows.filter(row => ids.includes(row.id));
        moved.forEach(row => Object.assign(row, req.postDataJSON()));
        return route.fulfill({ json: moved.map(row => ({ id: row.id })) });
      }
      const id = new URL(req.url()).searchParams.get("id")?.replace(/^eq\./, "");
      return route.fulfill({ json: id ? rows.filter(row => row.id === id) : rows });
    });
    const downloadsByPath = new Map<string, number>();
    let failFirstUpload = adminWrite;
    await page.route(api + "/storage/v1/object/**", async (route) => {
      const req = route.request();
      if (req.url().includes("/object/list/")) return route.fulfill({ json: [] });
      const [, path] = new URL(req.url()).pathname.split("/gift-library/");
      if (!path) return route.fallback();
      if (req.method() === "POST") {
        expect(adminWrite).toBe(true);
        if (failFirstUpload) {
          failFirstUpload = false;
          return route.fulfill({ status: 400, json: { error: "upload_failed" } });
        }
        const contentType = req.headers()["content-type"];
        const binary = req.postDataBuffer()!;
        let fileBytes = binary;
        let mime = contentType;
        if (contentType.includes("multipart/form-data")) {
          const body = await new Response(new Uint8Array(binary), {
            headers: { "content-type": contentType },
          }).formData();
          const item = [...body.values()].find((part) => typeof part !== "string");
          if (!item || typeof item === "string") throw new Error("Missing file in Storage upload");
          // Chromium omits file-backed bytes from intercepted multipart requests.
          const fixture = item.name === "wishes.mp4" ? "public/gift-media/wishes.mp4"
            : item.name === "moon.mp4" ? "public/gift-media/moon.mp4" : "public/gift-media/wishes.m4a";
          fileBytes = readFileSync(fixture);
          mime = item.type;
        }
        files.set(path, { bytes: fileBytes, type: mime });
        return route.fulfill({ status: 200, json: { Key: "gift-library/" + path } });
      }
      const media = files.get(path);
      if (!media) return route.fulfill({ status: 404 });
      downloadsByPath.set(path, (downloadsByPath.get(path) ?? 0) + 1);
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers().range ?? "");
      if (range) {
        const start = Number(range[1]);
        const end = range[2] ? Math.min(Number(range[2]), media.bytes.length - 1) : media.bytes.length - 1;
        return route.fulfill({
          status: 206, body: media.bytes.subarray(start, end + 1), contentType: media.type,
          headers: { "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${media.bytes.length}` },
        });
      }
      return route.fulfill({ body: media.bytes, contentType: media.type });
    });
    return (path: string) => downloadsByPath.get(path) ?? 0;
  }
  await adminAccessApi(admin);
  await libraryApi(admin, true);
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.goto("./admin?section=gifts&giftView=library");
  for (const [kind, title, asset] of [
    ["video", titleVideo, "public/gift-media/moon.mp4"],
    ["audio", titleAudio, "public/gift-media/wishes.m4a"],
  ]) {
    await admin.getByRole("group", { name: "Тип материала", exact: true }).getByRole("radio", { name: kind === "video" ? "Видео" : "Музыка", exact: true }).check();
    await admin.getByLabel("Файл", { exact: true }).setInputFiles(kind === "video" ? [asset, "public/gift-media/wishes.mp4"] : asset);
    if (kind === "video") {
      await admin.setViewportSize({ width: 319, height: 844 });
      await expect(admin.getByRole("list", { name: "Выбранные материалы" }).getByRole("listitem")).toHaveCount(2);
      await admin.getByRole("group", { name: "Группа для загрузки", exact: true }).getByRole("radio", { name: "Праздники", exact: true }).check();
      await checkVideoCard(admin.getByRole("list", { name: "Выбранные материалы" }).getByRole("listitem").first());
      const boxes = await admin.getByRole("list", { name: "Выбранные материалы" }).getByRole("listitem").evaluateAll(
        (items) => items.map(item => item.getBoundingClientRect().top),
      );
      expect(boxes[0]).toBe(boxes[1]);
      const bounds = await admin.getByRole("list", { name: "Выбранные материалы" }).boundingBox();
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(319);
      await admin.setViewportSize({ width: 390, height: 844 });
    }
    await admin.getByLabel("Название 1", { exact: true }).fill(title);
    await admin.getByRole("button", { name: "Добавить в библиотеку", exact: true }).click();
    if (kind === "video") {
      await expect(admin.getByRole("button", { name: "Повторить незагруженные", exact: true })).toBeVisible();
      await expect(admin.getByRole("heading", { name: "wishes", exact: true })).toBeVisible();
      await admin.getByRole("button", { name: "Повторить незагруженные", exact: true }).click();
    }
    await expect(admin.getByText(title, { exact: true })).toBeVisible();
    const row = rows.find((item) => item.title === title)!;
    expect(files.get(row.path)?.bytes.equals(readFileSync(asset))).toBe(true);
  }
  const catalog = admin.locator(".gift-library-grid");
  const savedCard = catalog.getByRole("listitem").filter({ has: admin.getByRole("heading", { name: titleVideo }) });
  await savedCard.scrollIntoViewIfNeeded();
  await expect.poll(() => savedCard.locator("video:visible").evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThanOrEqual(2);
  await expect.poll(() => catalog.locator(".gift-video-card > video").evaluateAll((videos) =>
    videos.every(node => {
      const video = node as HTMLVideoElement;
      return video.videoWidth > 0 && !video.seeking && video.paused && video.readyState >= 2 && video.currentTime > 0;
    }),
  )).toBe(true);
  await savedCard.getByRole("button",{name:"Изменить " + titleVideo}).click();
  await savedCard.getByRole("textbox",{name:"Название"}).fill(titleVideo + " 2");
  await savedCard.getByRole("button",{name:"Сохранить",exact:true}).click();
  const renamed = catalog.getByRole("listitem").filter({has:admin.getByRole("heading",{name:titleVideo+" 2",exact:true})});
  await renamed.getByRole("button",{name:"Изменить " + titleVideo + " 2"}).click();
  await renamed.getByRole("textbox",{name:"Название"}).fill(titleVideo);
  await renamed.getByRole("button",{name:"Сохранить",exact:true}).click();
  await catalog.screenshot({path: test.info().outputPath("library-video-cards-390.png")});
  await checkVideoCard(savedCard);
  await admin.getByRole("button", { name: "Выбрать материалы" }).click();
  for (const title of [titleVideo, "wishes"]) await admin.getByRole("checkbox", { name: "Выбрать " + title, exact: true }).check();
  await admin.getByLabel("Переместить в группу").selectOption("none");
  await admin.getByRole("button", { name: "Переместить (2)" }).click();
  await expect(admin.getByRole("status").filter({ hasText: "Группа материалов изменена" })).toBeVisible();
  await expect(admin.locator(".gift-library-grid li")).toHaveCount(2);
  expect(rows).toHaveLength(3);
  expect(new Set(rows.map(row => row.id)).size).toBe(3);
  expect(rows.filter(row => row.title === "wishes")).toHaveLength(1);
  const partner = await browser.newPage({ baseURL, viewport: { width: 319, height: 760 } });
  const recipient = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    await authenticated(partner);
    const partnerState = await giftApi(partner, true);
    await libraryApi(partner);
    await partner.goto("./gifts?order=" + order);
    await partner.getByRole("button", { name: "Добавить видео сейчас" }).click();
    await partner.getByRole("checkbox", { name: /Подтверждаю право/ }).check();
    const clip = partner.getByRole("button", { name: titleVideo, exact: true });

    await expect(clip).toBeVisible();
    await partner.getByRole("group",{name:"Ориентация",exact:true}).getByRole("button",{name:"Горизонтальная",exact:true}).click();
    await expect(clip).toBeHidden();
    await partner.getByRole("group",{name:"Ориентация",exact:true}).getByRole("button",{name:"Вертикальная",exact:true}).click();
    await expect(clip).toBeVisible();
    await partner.getByRole("group",{name:"Группа",exact:true}).getByRole("button",{name:"Праздники",exact:true}).click();
    await expect(clip).toBeHidden();
    await partner.getByRole("group",{name:"Группа",exact:true}).getByRole("button",{name:"Без группы",exact:true}).click();
    await expect(clip).toBeVisible();
    await checkGiftVideoGrid(partner, titleVideo);
    await clip.click();
    await partner.getByRole("button", { name: "Продолжить в редакторе" }).click();
    await expect(partner.locator(".gift-recipient-track").first()).toContainText(titleVideo);
    await partner.getByRole("button", { name: "Загрузить видео", exact: true }).click();
    await expect(partner.getByRole("button", { name: "Проверить видео и опубликовать" })).toBeVisible();
    expect(partnerState.uploadBodies[0].equals(readFileSync("public/gift-media/moon.mp4"))).toBe(true);

    const recipientState = await giftApi(recipient, true);
    const recipientReads = await libraryApi(recipient);
    await recipient.goto("./card/" + token);
    await expect(recipient.getByRole("heading", { name: "Kinder", exact: true })).toBeVisible();
    const track = recipient.getByRole("button", { name: titleAudio, exact: true });
    await recipient.getByRole("button",{name:"Каталог",exact:true}).click();
    await expect(track).toBeVisible();
    await checkGiftVideoGrid(recipient, titleVideo);
    const audioPath = rows.find(row => row.title === titleAudio)!.path;
    expect(recipientReads(audioPath)).toBe(0);
    await track.click();
    await expect.poll(() => recipientReads(audioPath)).toBeGreaterThan(0);
    await expect(recipient.getByLabel("Код с вкладыша")).toHaveCount(0);
    expect(recipientState.writes).not.toContain("claim");
    await recipient.getByRole("checkbox", { name: /Подтверждаю право/ }).check();
    const chooser = recipient.waitForEvent("filechooser");
    await recipient.getByRole("button", { name: "Продолжить в редакторе" }).click();
    const original = "test-assets/fixtures/h264-aac.mp4";
    await (await chooser).setFiles(original);
    await expect(recipient.locator(".gift-recipient-track").nth(1)).toContainText(titleAudio);
    await recipient.getByRole("button", { name: "Звук", exact:true }).click();
    await recipient.getByRole("button", { name: "Выбрать из библиотеки" }).click();
    await recipient.getByRole("button", { name: titleVideo, exact: true }).click();
    await recipient.getByRole("button", { name: "Продолжить в редакторе" }).click();
    await expect(recipient.locator(".gift-recipient-track").first()).toContainText("h264-aac.mp4");
    await expect(recipient.locator(".gift-recipient-track").nth(1)).toContainText(titleVideo);
    await recipient.getByRole("button", { name: "Загрузить видео", exact: true }).click();
    await expect.poll(() => recipientState.writes).toContain("completeUpload");
    expect(recipientState.uploadBodies[0].equals(readFileSync(original))).toBe(false);
  } finally {
    await partner.close();
    await recipient.close();
  }
});

test("positions the gift sticker on a landscape A4 PDF", async ({ page }) => {
  await page.setViewportSize({width:379,height:604});
  await authenticated(page);
  await giftApi(page, true);
  await page.goto("./gifts?order=" + order);
  await page.getByRole("button",{name:"Разместить на А4"}).click();
  await page.getByLabel("Ориентация листа").selectOption("horizontal");
  await page.getByLabel("Ширина на А4, мм").fill("70");
  const sticker = page.getByRole("button",{name:"Переместить наклейку по листу А4"});
  const before = await sticker.boundingBox();
  await sticker.press("ArrowLeft");
  expect((await sticker.boundingBox())!.x).toBeLessThan(before!.x);
  const pdf = page.getByRole("link",{name:"Открыть PDF на А4"});
  await expect(pdf).toBeVisible();
  const bytes = await pdf.evaluate(async el => Array.from(new Uint8Array(await (await fetch(el.getAttribute("href")!)).arrayBuffer())));
  const {PDFDocument} = await import("pdf-lib");
  const sheet = (await PDFDocument.load(Uint8Array.from(bytes))).getPage(0);
  expect(sheet.getWidth()*25.4/72).toBeCloseTo(297);
  expect(sheet.getHeight()*25.4/72).toBeCloseTo(210);
});
