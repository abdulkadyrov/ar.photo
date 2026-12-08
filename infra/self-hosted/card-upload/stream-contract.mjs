import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { cardUploadServer, exactBytes } from "./server.mjs";

test("the final byte is forwarded only after the stream ends at the reserved size", async () => {
  async function* input() {
    yield Buffer.from("ab");
    yield Buffer.from("c");
  }
  const bytes = [];
  for await (const part of exactBytes(input(), 3)) bytes.push(part);
  assert.equal(Buffer.concat(bytes).toString(), "abc");
  for (const size of [2, 4]) {
    const sent = [];
    await assert.rejects(async () => {
      for await (const part of exactBytes(input(), size)) sent.push(part);
    }, /upload_size_mismatch/);
    assert.ok(Buffer.concat(sent).length < size);
  }
});

test("only an authorized reservation can write to its immutable Storage path", async (t) => {
  const calls = [];
  const env = {
    SUPABASE_URL: "http://api.test",
    SUPABASE_SERVICE_ROLE_KEY: "test-service",
    POSTCARD_TOKEN_SALT: "x".repeat(32),
    PUBLIC_MANIFEST_ALLOWED_ORIGINS: "https://app.test",
    SUPABASE_PUBLISHABLE_KEYS: '{"default":"test-public"}',
  };
  const path = "/functions/v1/postcard-buyer/upload/" + "a".repeat(32) + "/00000000-0000-4000-8000-000000000001";
  const target = { bucket: "videos-private", path: "accounts/test/video.mp4", sizeBytes: 3, mimeType: "video/mp4" };
  let allowed = true,
    lookup = target;
  const server = cardUploadServer(env, async (url, opts) => {
    calls.push(url.pathname);
    if (url.pathname.endsWith("/consume_public_manifest_rate_limit")) return Response.json(allowed);
    if (url.pathname.endsWith("/postcard_buyer_upload_target")) return Response.json(lookup);
    assert.equal(url.pathname, "/storage/v1/object/videos-private/accounts/test/video.mp4");
    assert.equal(opts.headers["x-upsert"], "false");
    assert.equal(opts.headers["content-length"], "3");
    const parts = [];
    for await (const part of opts.body) parts.push(part);
    assert.equal(Buffer.concat(parts).toString(), "abc");
    return Response.json({ ok: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const headers = {
    origin: "https://app.test",
    apikey: "test-public",
    "content-type": "video/mp4",
    "x-postcard-edit-token": "b".repeat(64),
  };
  const put = async (overrides = {}, body = "abc") =>
    (
      await fetch("http://127.0.0.1:" + server.address().port + path, {
        method: "PUT",
        headers: { ...headers, ...overrides },
        body,
      })
    ).status;
  assert.equal(await put({ origin: "https://other.test" }), 403);
  assert.equal(await put({ apikey: "wrong" }), 401);
  assert.equal(await put({ "x-postcard-edit-token": "wrong" }), 400);
  assert.deepEqual(calls, []);
  allowed = false;
  assert.equal(await put(), 429);
  allowed = true;
  lookup = { error: "invalid_card" };
  assert.equal(await put(), 404);
  lookup = { error: "postcard_locked" };
  assert.equal(await put(), 409);
  lookup = target;
  assert.equal(await put({}, "abcde"), 422);
  assert.equal(await put({ "content-type": "audio/mpeg" }), 422);
  lookup = { ...target, uploadedSize: 3 };
  assert.equal(await put(), 200);
  assert.ok(calls.every((path) => path.startsWith("/rest/v1/rpc/")));
  lookup = target;
  assert.equal(await put(), 200);
});
