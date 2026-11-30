import "@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "@supabase/supabase-js";
import {
  corsHeaders,
  createPublicManifest,
  extractPublicSlug,
  parseAllowedOrigins,
  parseVideoViewport,
  requestNetworkIdentifier,
  sha256Hex,
  type PublicManifestSource,
} from "./manifest.ts";

import { demoManifestPolicy } from "./demoPolicy.ts";
import { signManifestAssets } from "./manifestSigning.ts";

Deno.serve(async (request) => {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const rateLimitSalt = Deno.env.get("PUBLIC_MANIFEST_RATE_LIMIT_SALT");
  const allowedOrigins = parseAllowedOrigins(Deno.env.get("PUBLIC_MANIFEST_ALLOWED_ORIGINS") ?? "");
  const cors = corsHeaders(request.headers.get("origin"), allowedOrigins);

  if (!cors) return json({ code: "origin_not_allowed" }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "GET") return json({ code: "method_not_allowed" }, 405, cors);
  if (!supabaseUrl || !serviceRoleKey || !rateLimitSalt || rateLimitSalt.length < 32) {
    return json({ code: "manifest_not_configured" }, 503, cors);
  }

  const publicSlug = extractPublicSlug(request.url);
  if (!publicSlug) return json({ code: "not_found" }, 404, cors);

  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
  });
  const networkId = requestNetworkIdentifier(request.headers);
  const [ipHash, slugHash] = await Promise.all([
    sha256Hex(`${rateLimitSalt}|ip|${networkId}`),
    sha256Hex(`${rateLimitSalt}|slug|${publicSlug}`),
  ]);
  const [ipLimit, slugLimit] = await Promise.all([
    client.rpc("consume_public_manifest_rate_limit", {
      p_bucket_key: `ip:${ipHash}`,
      p_max_requests: 60,
      p_window_seconds: 60,
    }),
    client.rpc("consume_public_manifest_rate_limit", {
      p_bucket_key: `slug:${slugHash}`,
      p_max_requests: 240,
      p_window_seconds: 60,
    }),
  ]);
  if (ipLimit.error || slugLimit.error) {
    console.error("Public manifest rate limit unavailable", {
      code: ipLimit.error?.code ?? slugLimit.error?.code,
    });
    return json({ code: "manifest_unavailable" }, 503, cors);
  }
  if (!ipLimit.data || !slugLimit.data) {
    return json({ code: "rate_limited" }, 429, { ...cors, "retry-after": "60" });
  }

  const metadata = await client.rpc("get_public_demo_metadata", { p_public_slug: publicSlug });
  if (metadata.error) return json({ code: "manifest_unavailable" }, 503, cors);
  let demoPolicy;
  try {
    demoPolicy = demoManifestPolicy(metadata.data);
  } catch {
    return json({ code: "manifest_unavailable" }, 503, cors);
  }
  if (demoPolicy.expired) return json({ code: "demo_expired" }, 410, cors);
  const resolved = await client.rpc("get_public_ar_manifest_source", { p_public_slug: publicSlug });
  const sources = (resolved.data ?? []) as PublicManifestSource[];
  if (resolved.error) {
    console.error("Public manifest source unavailable", { code: resolved.error.code });
    return json({ code: "manifest_unavailable" }, 503, cors);
  }
  if (!sources.length) return json({ code: "not_found" }, 404, cors);

  // The signed manifest source already enforced publication/subscription rules.
  // A postcard changes only its video's printed window; no shop or purchaser
  // information is exposed and legacy works keep their full-marker geometry.
  const item = await client.from("ar_items").select("id").eq("public_slug", publicSlug).maybeSingle();
  let postcardFrameTemplate: "milka-gift" | undefined;
  if (item.error) return json({ code: "manifest_unavailable" }, 503, cors);
  if (item.data) {
    const card = await client
      .from("postcard_cards")
      .select("video_viewport,display_mode,postcard_batches(template_code)")
      .eq("ar_item_id", item.data.id)
      .maybeSingle();
    if (card.error) {
      // During a rolling deployment, old schemas can serve existing printed QR
      // links before the postcard migration is installed. Other errors fail closed.
      if (!["42P01", "42703", "PGRST204", "PGRST205"].includes(card.error.code))
        return json({ code: "manifest_unavailable" }, 503, cors);
    } else if (card.data) {
      try {
        const viewport = parseVideoViewport(card.data.video_viewport);
        if (viewport && sources.length !== 1) return json({ code: "manifest_unavailable" }, 503, cors);
        if (viewport) sources[0] = { ...sources[0], video_viewport: viewport };
        const batch = card.data.postcard_batches as { template_code?: string } | null;
        if (
          viewport &&
          card.data.display_mode === "frame" &&
          batch?.template_code === "milka-gift" &&
          new URL(request.url).searchParams.get("postcardFrame") === "1"
        )
          postcardFrameTemplate = "milka-gift";
      } catch {
        return json({ code: "manifest_unavailable" }, 503, cors);
      }
    }
  }

  let signedTargets;
  try {
    signedTargets = await signManifestAssets(client.storage, sources, demoPolicy.ttl);
  } catch {
    console.error("Public manifest bundle signing failed", { targetCount: sources.length });
    return json({ code: "manifest_unavailable" }, 503, cors);
  }

  const expiresAt = new Date(Date.now() + demoPolicy.ttl * 1000).toISOString();
  return json(
    {
      ...createPublicManifest(sources, signedTargets, expiresAt),
      ...(demoPolicy.demo ? { demo: demoPolicy.demo } : {}),
      ...(postcardFrameTemplate ? { postcardFrameTemplate } : {}),
    },
    200,
    cors,
  );
});

function json(payload: Record<string, unknown>, status: number, extraHeaders: Record<string, string> = {}) {
  return Response.json(payload, {
    status,
    headers: {
      "cache-control": "private, no-store, max-age=0",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
      ...extraHeaders,
    },
  });
}
