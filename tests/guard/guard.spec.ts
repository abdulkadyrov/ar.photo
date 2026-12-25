import { test, expect } from "@playwright/test";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { makeGuard } from "../../infra/self-hosted/guard/server.mjs";

test("proves registration and recovery locally, with no challenge on the QR route", async ({ page, browserName }) => {
  const calls: string[] = [];
  const { server } = makeGuard(
    { API: "http://127.0.0.1", PUBLIC_KEY: "fixture", MONITOR_TOKEN: randomBytes(32).toString("hex") },
    {
      proxy: async (url: string) => {
        calls.push(url.split("?")[0]);
        return { status: 200, body: "{}", headers: { "content-type": "application/json" } };
      },
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const seen: string[] = [];
    await page.route(/\/(ar\.photo\/security|auth\/v1)\//, async (route) => {
      const u = new URL(route.request().url());
      seen.push(u.pathname);
      const response = await fetch("http://127.0.0.1:" + server.address().port + u.pathname + u.search, {
        method: route.request().method(),
        headers: { "x-guard-peer": "127.0.0.1" },
        body: route.request().postData(),
      });
      await route.fulfill({ status: response.status, body: await response.text(), contentType: "application/json" });
    });
    await page.setViewportSize({ width: browserName === "chromium" ? 319 : 390, height: 844 });
    await page.goto("./ar/example?view=video");
    await expect(page.locator("video").first()).toBeAttached({ timeout: 10000 });
    expect(seen).toEqual([]);
    await expect(page.locator("altcha-widget, iframe[src*='challenges.cloudflare.com']")).toHaveCount(0);
    for (const action of ["register", "reset-password"]) {
      await page.goto("./" + action);
      await page.locator("input[name=email]").fill("fixture@example.test");
      if (action === "register") {
        for (const name of ["password", "confirmPassword"])
          await page.locator("input[name=" + name + "]").fill("LocalFixture123");
        await page.locator("input[name=termsAccepted]").check();
      }
      const submit = page.getByRole("button", {
        name: action === "register" ? "Создать кабинет" : "Получить ссылку",
        exact: true,
      });
      await expect(submit).toBeEnabled({ timeout: 20000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await submit.click();
      await expect(page.getByText(/Письмо отправлено на|Если такой аккаунт существует/)).toBeVisible();
    }
    expect(calls).toEqual(["/auth/v1/signup", "/auth/v1/recover"]);
  } finally {
    server.close();
  }
});
