import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { limits, metrics } from "./policy.mjs";
import { makeGuard } from "./server.mjs";
import { botCheck } from "./challenge.mjs";
import { solveChallenge } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/pbkdf2";

test("one-use local challenge is bound to the operation", async () => {
  const provider = botCheck({});
  const challenge = await provider.create("signup");
  const solution = await solveChallenge({ challenge, deriveKey });
  const token = Buffer.from(JSON.stringify({ challenge, solution })).toString("base64");
  assert.equal(await provider.verify(token, "recover"), false);
  assert.equal(await provider.verify(token, "signup"), true);
  assert.equal(await provider.verify(token, "signup"), false);
});
test("Turnstile enforces action, host, success and single use", async () => {
  const env = { TURNSTILE_SITE_KEY: "fixture", TURNSTILE_SECRET_KEY: "fixture" };
  assert.throws(() => botCheck({ TURNSTILE_SITE_KEY: "fixture" }));
  const data = { action: "recover", hostname: "other.example", success: true };
  const provider = botCheck(env, async () => Response.json(data));
  assert.equal(await provider.verify("example", "recover"), false);
  data.hostname = "khanzama.ru";
  assert.equal(await provider.verify("example", "signup"), false);
  data.success = false;
  assert.equal(await provider.verify("example", "recover"), false);
  data.success = true;
  assert.equal(await provider.verify("example", "recover"), true);
  assert.equal(await provider.verify("example", "recover"), false);
});
test("backoff grows, does not extend on denied attempts and clears after success", () => {
  let time = 0;
  const p = limits(() => time);
  const start = () => p.login("local", "fixture");
  const first = start();
  assert.equal(start().wait, 2);
  first.finish(400);
  start().finish(400);
  start().finish(400);
  assert.equal(start().wait, 2);
  time += 2000;
  start().finish(400);
  assert.equal(start().wait, 4);
  time += 4000;
  start().finish(200);
  start().finish(400);
  assert.equal(start().wait, 0);
});
test("5 minute window, deduplication and 24h expiry", () => {
  let time = 0;
  const m = metrics(undefined, () => time);
  for (let i = 0; i < 20; i++) m.add("blocked");
  assert.equal(m.summary().alerts.length, 1);
  time += 300000;
  assert.equal(m.summary().recent.blocked, 0);
  assert.equal(m.summary().day.blocked, 20);
  time += 86400000;
  assert.equal(m.summary().day.blocked, 0);
  assert.equal(m.summary().alerts.length, 0);
});
async function fixture(t) {
  let time = 1000000;
  const calls = [];
  const env = { PUBLIC_KEY: "local", API: "http://127.0.0.1", MONITOR_TOKEN: randomBytes(32).toString("hex") };
  const { server, stats } = makeGuard(env, {
    clock: () => time,
    proxy: async (url, req, body) => {
      calls.push({ url, body });
      if (url.startsWith("/rest/"))
        return { status: req.headers.authorization === "Bearer fixture-admin" ? 200 : 403, headers: {}, body: "2" };
      return { status: 200, headers: {}, body: "{}" };
    },
    check: { config: { provider: "altcha" }, verify: async (token) => token === "fixture" },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const call = (path, data, headers = {}) =>
    fetch("http://127.0.0.1:" + server.address().port + path, {
      method: data ? "POST" : "GET",
      headers: { "x-guard-peer": "127.0.0.1", ...headers },
      body: JSON.stringify(data),
    });
  return { call, calls, stats, advance: (ms) => (time += ms) };
}
test("registration lock, retry-after, independent recovery and expiry on a stub Auth service", async (t) => {
  const { call, calls, advance } = await fixture(t);
  const signup = "/auth/v1/signup";
  const body = { gotrue_meta_security: { captcha_token: "fixture" }, email: "one@example.test" };
  for (let i = 0; i < 8; i++) assert.equal((await call(signup, {})).status, 400);
  const response = await call(signup, body);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "600");
  assert.equal(calls.length, 0);
  assert.equal((await call("/auth/v1/recover", body)).status, 200);
  assert.ok(!calls[0].body.includes("captcha"));
  advance(601000);
  assert.equal((await call(signup, body)).status, 200);
  for (let i = 0; i < 2; i++) assert.equal((await call(signup, body)).status, 200);
  assert.equal((await call(signup, body)).status, 429);
  assert.equal((await call("/auth/v1/token?grant_type=refresh_token", { refresh_token: "fixture" })).status, 200);
});
test("stats require admin grant, omit personal data, and alert token is separate", async (t) => {
  const { call } = await fixture(t);
  const path = "/ar.photo/security/summary";
  assert.equal((await call(path)).status, 401);
  assert.equal((await call(path, undefined, { authorization: "Bearer fixture-user" })).status, 403);
  await call("/auth/v1/signup", { email: "test@example.test" });
  const res = await call(path, undefined, { authorization: "Bearer fixture-admin" });
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  const report = await res.json();
  assert.equal(report.registered, 2);
  assert.equal(report.day.captcha, 1);
  assert.ok(!JSON.stringify(report).includes("example.test"));
  assert.equal((await call("/ar.photo/security/alerts")).status, 404);
});
test("REST bursts are limited and recover independently from auth", async (t) => {
  const { call, advance } = await fixture(t);
  for (let i = 0; i < 100; i++) assert.equal((await call("/rest-check")).status, 200);
  assert.equal((await call("/rest-check")).status, 429);
  assert.equal((await call("/ar.photo/security/config")).status, 200);
  advance(1000);
  assert.equal((await call("/rest-check")).status, 200);
});
