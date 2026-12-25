import { createChallenge, verifySolution, randomInt } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/pbkdf2";
import { randomBytes, createHash } from "node:crypto";

export function botCheck(env, send = fetch) {
  const sitekey = env.TURNSTILE_SITE_KEY,
    secret = env.TURNSTILE_SECRET_KEY;
  if (Boolean(sitekey) !== Boolean(secret)) throw Error("Incomplete Turnstile configuration");
  // Ephemeral keys also invalidate outstanding local challenges after restart.
  const options = {
    deriveKey,
    hmacSignatureSecret: randomBytes(32).toString("hex"),
    hmacKeySignatureSecret: randomBytes(32).toString("hex"),
  };
  const used = new Map();
  function consume(id) {
    if (used.has(id)) return false;
    for (const [k, deadline] of used) if (deadline < Date.now()) used.delete(k);
    if (used.size >= 10000) return false;
    used.set(id, Date.now() + 360000);
    return true;
  }
  return {
    config: sitekey ? { provider: "turnstile", sitekey } : { provider: "altcha" },
    create: (action) =>
      createChallenge({
        ...options,
        algorithm: "PBKDF2/SHA-256",
        cost: 1500,
        counter: randomInt(700, 1500),
        data: { action },
        expiresAt: new Date(Date.now() + 300000),
      }),
    async verify(token, action) {
      if (typeof token !== "string" || !token || token.length > 2048) return false;
      if (sitekey) {
        const result = await send("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
          method: "POST",
          body: new URLSearchParams({ secret, response: token }),
          signal: AbortSignal.timeout(6000),
          redirect: "error",
        });
        if (!result.ok) throw Error("Verification unavailable");
        const data = await result.json();
        return (
          data.success === true &&
          data.hostname === "khanzama.ru" &&
          data.action === action &&
          consume(createHash("sha256").update(token).digest("hex"))
        );
      }
      try {
        const { challenge, solution } = JSON.parse(Buffer.from(token, "base64").toString("utf8"));
        const p = challenge.parameters;
        if (!challenge.signature || !p.keySignature || p.cost !== 1500 || p.data.action !== action || !p.expiresAt)
          return false;
        const result = await verifySolution({ ...options, challenge, solution });
        return result.verified === true && consume(p.nonce);
      } catch {
        return false;
      }
    },
  };
}
