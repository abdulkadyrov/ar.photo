import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const maxBytes = 15 * 1024 * 1024;
const uploadPath = /^\/functions\/v1\/postcard-buyer\/upload\/([a-f0-9]{32})\/([a-f0-9-]{36})$/;
const hash = (salt, value) =>
  createHash("sha256")
    .update(salt + "|" + value)
    .digest("hex");

// Keep the last byte until EOF. Even an oversized chunked request cannot
// complete the Storage write before its declared length has been verified.
export async function* exactBytes(input, size) {
  let total = 0;
  let last;
  for await (const chunk of input) {
    if (!chunk.length) continue;
    total += chunk.length;
    if (total > size) throw new RangeError("upload_size_mismatch");
    if (last) yield last;
    if (chunk.length > 1) yield chunk.subarray(0, -1);
    last = chunk.subarray(-1);
  }
  if (total !== size || !last) throw new RangeError("upload_size_mismatch");
  yield last;
}

export function cardUploadServer(env, send = fetch) {
  const base = new URL(env.SUPABASE_URL);
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const salt = env.POSTCARD_TOKEN_SALT;
  const origins = new Set(
    (env.PUBLIC_MANIFEST_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  );
  if (!key || !salt || salt.length < 32 || !origins.size) throw new Error("Missing card upload configuration");
  const publicKeys = new Set(
    [env.SUPABASE_ANON_KEY, ...Object.values(JSON.parse(env.SUPABASE_PUBLISHABLE_KEYS ?? "{}"))].filter(
      (k) => typeof k === "string" && k,
    ),
  );
  if (!publicKeys.size) throw new Error("Missing public API keys");
  const credentials = { authorization: "Bearer " + key, apikey: key };
  async function rpc(name, payload, signal) {
    const response = await send(new URL("/rest/v1/rpc/" + name, base), {
      method: "POST",
      headers: { ...credentials, "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal,
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("RPC unavailable");
    }
    return response.json();
  }

  return createServer({ requestTimeout: 15 * 60_000, headersTimeout: 30_000 }, async (request, response) => {
    const origin = request.headers.origin ?? origins.values().next().value;
    const reply = (status, data) => {
      if (response.destroyed) return;
      response.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        vary: "Origin",
        ...(origins.has(origin) ? { "access-control-allow-origin": origin } : {}),
        ...(status === 429 ? { "retry-after": "60" } : {}),
      });
      response.end(JSON.stringify(data));
    };
    if (!origins.has(origin)) return reply(403, { code: "origin_not_allowed" });
    if (!publicKeys.has(request.headers.apikey)) return reply(401, { code: "invalid_api_key" });
    const match = uploadPath.exec(request.url?.split("?")[0] ?? "");
    const edit = request.headers["x-postcard-edit-token"];
    if (request.method !== "PUT" || !match || typeof edit !== "string" || !/^[a-f0-9]{64}$/.test(edit))
      return reply(400, { code: "invalid_upload" });
    const controller = new AbortController();
    response.once("close", () => {
      if (!response.writableEnded) controller.abort();
    });
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15 * 60_000)]);
    try {
      const [, card, id] = match;
      const allowed = await rpc(
        "consume_public_manifest_rate_limit",
        {
          p_bucket_key: "slug:" + hash(salt, "upload-card|" + card),
          p_max_requests: 30,
          p_window_seconds: 60,
        },
        signal,
      );
      if (allowed !== true) return reply(429, { code: "rate_limited", retryAfterSeconds: 60 });
      const target = await rpc(
        "postcard_buyer_upload_target",
        {
          p_public_token: card,
          p_edit_hash: hash(salt, "edit|" + card + "|" + edit),
          p_upload_id: id,
        },
        signal,
      );
      if (target?.error === "postcard_locked") return reply(409, { code: "postcard_locked" });
      if (!target || target.error || target.bucket !== "videos-private" || typeof target.path !== "string")
        return reply(404, { code: "invalid_upload" });
      const size = target.sizeBytes;
      const length = request.headers["content-length"];
      const segments = target.path.split("/");
      if (
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > maxBytes ||
        segments.some((s) => !s || s === "." || s === "..")
      )
        return reply(422, { code: "invalid_upload" });
      if (length !== undefined && Number(length) !== size) return reply(422, { code: "upload_size_mismatch" });
      if (request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== target.mimeType)
        return reply(422, { code: "invalid_upload" });
      if (target.uploadedSize === size) return reply(200, { uploaded: true });
      const url = new URL("/storage/v1/object/videos-private/" + segments.map(encodeURIComponent).join("/"), base);
      const stored = await send(url, {
        method: "POST",
        headers: {
          ...credentials,
          "content-type": target.mimeType,
          "content-length": String(size),
          "x-upsert": "false",
        },
        body: exactBytes(request, size),
        duplex: "half",
        signal,
        redirect: "error",
      });
      await stored.body?.cancel();
      if (!stored.ok) return reply(422, { code: "upload_failed" });
      return reply(200, { uploaded: true });
    } catch (error) {
      if (error instanceof RangeError || error?.cause instanceof RangeError)
        return reply(422, { code: "upload_size_mismatch" });
      return reply(503, { code: "service_unavailable" });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  cardUploadServer(process.env).listen(4187, "0.0.0.0");
