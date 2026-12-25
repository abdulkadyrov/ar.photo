import { createServer, request, Agent } from "node:http";
import { isIP } from "node:net";
import { pathToFileURL } from "node:url";
import { timingSafeEqual } from "node:crypto";
import { limits, metrics } from "./policy.mjs";
import { botCheck } from "./challenge.mjs";

const prefix = "/ar.photo/security/";
const actions = new Set(["signup", "recover", "otp", "magiclink", "resend", "token", "verify"]);
const validMail = new Set(["signup", "recover", "otp", "magiclink", "resend"]);
const maxBody = 16 * 1024;

function equal(a, b) {
  const aa = Buffer.from(a || ""),
    bb = Buffer.from(b || "");
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
async function readBody(req) {
  const buffers = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBody) throw Error();
    buffers.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(buffers).toString());
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error();
  return data;
}

export function gateway(base) {
  const agent = new Agent({ keepAlive: true, maxSockets: 3 });
  const other = new Agent({ keepAlive: true, maxSockets: 8 });
  return async (url, req, body, ip, login) => {
    const headers = {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(body),
      "x-forwarded-for": ip,
      "x-forwarded-proto": "https",
      "x-forwarded-host": "khanzama.ru",
    };
    for (const k of ["authorization", "apikey", "origin", "user-agent", "x-client-info", "x-supabase-api-version"]) {
      if (req.headers[k]) headers[k] = req.headers[k];
    }
    return new Promise((resolve, reject) => {
      const upstream = request(
        new URL(url, base),
        { method: "POST", agent: login ? agent : other, headers, signal: AbortSignal.timeout(20000) },
        (res) => {
          const parts = [];
          res.on("data", (chunk) => parts.push(chunk));
          res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
          res.on("error", reject);
        },
      );
      upstream.on("error", reject);
      upstream.end(body);
    });
  };
}

export function makeGuard(env, { clock = Date.now, proxy = gateway(env.API), check = botCheck(env) } = {}) {
  if (!env.API || !env.PUBLIC_KEY || !(env.MONITOR_TOKEN?.length >= 40)) throw Error("Missing guard configuration");
  const policy = limits(clock),
    stats = metrics(env.STATS_FILE, clock);
  let active = 0;
  const server = createServer(
    { requestTimeout: 12000, headersTimeout: 8000, connectionsCheckingInterval: 3000 },
    async (req, res) => {
      res.setHeader("cache-control", "private, no-store");
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.setHeader("x-content-type-options", "nosniff");
      const reply = (status, data) => {
        res.statusCode = status;
        res.end(JSON.stringify(data));
      };
      const error = (status, code) => reply(status, { code: status, error_code: code, msg: code });
      const block = (seconds) => {
        stats.add("blocked");
        res.setHeader("retry-after", Math.max(1, seconds));
        error(429, "over_request_rate_limit");
      };
      // Caddy replaces this field with the socket peer. Never read arbitrary X-Forwarded-For.
      const ip = req.headers["x-guard-peer"];
      if (!isIP(ip)) return error(400, "peer_missing");
      const net =
        isIP(ip) === 6
          ? new URL("http://[" + ip + "]/").hostname
              .slice(1, -1)
              .split("::")
              .map((x) => (x ? x.split(":") : []))
              .reduce((a, b) => a.concat(Array(8 - a.length - b.length).fill("0"), b))
              .slice(0, 4)
              .join(":")
          : ip;
      if (active >= 64) return block(5);
      active++;
      let attempt,
        status = 503;
      try {
        const url = new URL(req.url, "http://guard.local");
        const path = url.pathname;
        if (req.method === "GET" && path === "/rest-check") {
          stats.add("rest");
          const wait =
            policy.take("rest", 750, 1) || policy.take("rest:" + net, 1200, 60) || policy.take("burst:" + net, 100, 1);
          return wait ? block(wait) : reply(200, {});
        }
        if (req.method === "GET" && path.startsWith(prefix)) {
          const wait = policy.take("guard", 100, 1) || policy.take("guard:" + net, 120, 60);
          if (wait) return block(wait);
          const route = path.slice(prefix.length);
          if (route === "config") return reply(200, check.config);
          if (route === "challenge" && check.config.provider === "altcha") {
            const action = url.searchParams.get("action");
            if (!validMail.has(action)) return error(400, "invalid_action");
            const limit = policy.take("challenge:" + net, 40, 60);
            return limit ? block(limit) : reply(200, await check.create(action));
          }
          if (route === "alerts" && equal(req.headers.authorization, "Bearer " + env.MONITOR_TOKEN)) {
            return reply(200, { alerts: stats.summary().alerts });
          }
          if (route === "summary") {
            const token = req.headers.authorization;
            if (!token?.startsWith("Bearer ")) return error(401, "unauthorized");
            const result = await proxy(
              "/rest/v1/rpc/admin_security_registrations",
              { headers: { authorization: token, apikey: env.PUBLIC_KEY } },
              "{}",
              ip,
              false,
            );
            if (result.status !== 200) return error(result.status >= 500 ? 503 : 403, "access_denied");
            const registered = JSON.parse(result.body.toString());
            if (!Number.isSafeInteger(registered) || registered < 0) throw Error();
            return reply(200, { ...stats.summary(), registered, provider: check.config.provider });
          }
          return error(404, "not_found");
        }
        const action = path.replace(/\/$/, "").split("/").at(-1);
        if (
          req.method !== "POST" ||
          !actions.has(action) ||
          !["/auth/v1/" + action, "/auth/v1/" + action + "/"].includes(path)
        )
          return error(404, "not_found");
        const grants = url.searchParams.getAll("grant_type");
        if (grants.length > 1) return error(400, "invalid_grant");
        const mail = validMail.has(action);
        const login = action === "token" && !["refresh_token", "pkce", "id_token"].includes(grants[0]);
        const kind = login ? "login" : mail ? (["signup", "recover"].includes(action) ? action : "mail") : "session";
        if (kind !== "session") stats.add(kind);
        const wait =
          policy.take("all:" + kind, login ? 25 : mail ? 15 : 100, 1) ||
          policy.take(kind + ":" + net, mail ? 8 : login ? 40 : 600, mail ? 600 : 60);
        if (wait) return block(wait);
        if (Number(req.headers["content-length"]) > maxBody) return error(413, "request_too_large");
        let data;
        try {
          data = await readBody(req);
        } catch {
          return error(400, "invalid_body");
        }
        const identity = String(data.email || data.phone || "")
          .trim()
          .toLowerCase()
          .slice(0, 320);
        if (mail) {
          const token = data.gotrue_meta_security?.captcha_token;
          if (!(await check.verify(token, action))) {
            stats.add("captcha");
            return error(400, "captcha_failed");
          }
          delete data.gotrue_meta_security;
          const delay = policy.take("address:" + kind + ":" + identity, 3, 900);
          if (delay) return block(delay);
        }
        if (login) {
          attempt = policy.login(net, identity);
          if (attempt.wait) return block(attempt.wait);
        }
        const result = await proxy("/auth/v1/" + action + url.search, req, JSON.stringify(data), ip, login);
        status = result.status;
        if (status >= 500) stats.add("unavailable");
        if (status === 429) stats.add("blocked");
        if (login && [400, 401, 403, 422].includes(status)) stats.add("failed");
        for (const h of [
          "content-type",
          "retry-after",
          "x-supabase-api-version",
          "x-sb-error-code",
          "x-request-id",
          "access-control-allow-origin",
          "access-control-expose-headers",
          "vary",
        ]) {
          if (result.headers[h]) res.setHeader(h, result.headers[h]);
        }
        res.statusCode = status;
        res.end(result.body);
      } catch {
        stats.add("unavailable");
        error(503, "temporarily_unavailable");
      } finally {
        active--;
        attempt?.finish?.(status);
      }
    },
  );
  server.maxConnections = 256;
  server.on("close", stats.save);
  return { server, stats };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { server, stats } = makeGuard(process.env);
  const save = () => {
    try {
      stats.save();
    } catch {
      console.error("Cannot save guard metrics");
    }
  };
  setInterval(save, 10000).unref();
  process.on("SIGTERM", () => {
    save();
    server.close();
  });
  server.listen(4188, "0.0.0.0");
}
