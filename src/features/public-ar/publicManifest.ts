import { kinderShowcase, isPublicShowcase } from "../../shared/demo/kinderShowcase";
import { z } from "zod";
import { getPublicRuntimeConfig } from "../../shared/config/env";
import { getPostcardTemplate } from "../postcards/postcardTemplates";

const assetUrl = z.string().url();
export const videoViewportSchema = z
  .object({
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
    width: z.number().finite().positive().max(1),
    height: z.number().finite().positive().max(1),
  })
  .strict()
  .refine((rect) => rect.x + rect.width <= 1 && rect.y + rect.height <= 1, {
    message: "Video viewport must remain inside the marker",
  });
export type VideoViewport = z.infer<typeof videoViewportSchema>;
const markerSchema = z
  .object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    aspectRatio: z.number().positive(),
  })
  .strict();
const behaviorSchema = z
  .object({
    autoplay: z.boolean(),
    loop: z.boolean(),
    markerLost: z.enum(["pause_hide", "continue_audio_hide", "stop_reset"]),
    audioDefault: z.enum(["muted", "user_enabled"]),
  })
  .strict();
const assetsSchema = z
  .object({
    trackingAssetUrl: assetUrl,
    videoUrl: assetUrl,
    posterUrl: assetUrl,
  })
  .strict();
const targetSchema = z
  .object({
    targetId: z.string().min(1).max(64),
    title: z.string().min(1).max(160),
    marker: markerSchema,
    behavior: behaviorSchema,
    fallbackEnabled: z.boolean(),
    assets: assetsSchema,
    videoViewport: videoViewportSchema.optional(),
  })
  .strict();
const commonManifestShape = {
  demo: z
    .object({ expiresAt: z.string().datetime({ offset: true }) })
    .strict()
    .optional(),
  title: z.string().min(1).max(160),
  marker: markerSchema,
  behavior: behaviorSchema,
  fallbackEnabled: z.boolean(),
  assets: assetsSchema,
  videoViewport: videoViewportSchema.optional(),
  signedUrlsExpireAt: z.string().datetime({ offset: true }),
};
const publicManifestSchema = z.union([
  z
    .object({
      version: z.literal(1),
      ...commonManifestShape,
      postcardFrameTemplate: z.literal("milka-gift").optional(),
    })
    .strict(),
  z.object({ version: z.literal(2), ...commonManifestShape, targets: z.array(targetSchema).min(2).max(50) }).strict(),
]);

export type PublicArManifest = z.infer<typeof publicManifestSchema>;
export type PublicArTarget = z.infer<typeof targetSchema>;
export type PublicManifestErrorCode =
  "not_found" | "demo_expired" | "rate_limited" | "unavailable" | "invalid_response";

export class PublicManifestError extends Error {
  constructor(
    readonly code: PublicManifestErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PublicManifestError";
  }
}

export function initialArMuted(manifest: PublicArManifest) {
  return publicArTargets(manifest).every((target) => target.behavior.audioDefault !== "user_enabled");
}

export function publicArTargets(manifest: PublicArManifest): PublicArTarget[] {
  if (manifest.version === 2) return manifest.targets;
  const calibrated = manifest.postcardFrameTemplate && getPostcardTemplate(manifest.postcardFrameTemplate).previewFrame;
  const viewport = calibrated
    ? { x: calibrated.x, y: calibrated.y, width: calibrated.width, height: calibrated.height }
    : manifest.videoViewport;
  return [
    {
      targetId: "target-0",
      title: manifest.title,
      marker: manifest.marker,
      behavior: manifest.behavior,
      fallbackEnabled: manifest.fallbackEnabled,
      assets: manifest.assets,
      ...(viewport ? { videoViewport: viewport } : {}),
    },
  ];
}

export async function loadPublicManifest(publicSlug: string, signal?: AbortSignal): Promise<PublicArManifest> {
  if (isPublicShowcase(publicSlug)) return loadShowcaseManifest(publicSlug === kinderShowcase.slug);
  const config = getPublicRuntimeConfig();
  if (!config.supabaseUrl || !config.supabasePublishableKey) {
    if (config.authMode === "demo") return loadDemoManifest(publicSlug);
    throw new PublicManifestError("unavailable", "AR Photo временно не настроен");
  }

  const endpoint = `${config.supabaseUrl.replace(/\/$/, "")}/functions/v1/public-ar-manifest/${encodeURIComponent(publicSlug)}?postcardFrame=1`;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      headers: { apikey: config.supabasePublishableKey },
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new PublicManifestError("unavailable", "Не удалось подключиться к AR Photo");
  }

  if (response.status === 410) throw new PublicManifestError("demo_expired", "Срок демо завершён");
  if (response.status === 404) throw new PublicManifestError("not_found", "AR-фотография не найдена");
  if (response.status === 429)
    throw new PublicManifestError("rate_limited", "Слишком много запросов. Попробуйте позже");
  if (!response.ok) throw new PublicManifestError("unavailable", "AR-фотография временно недоступна");

  return parsePublicArManifest(await response.json().catch(() => null));
}

export function parsePublicArManifest(value: unknown): PublicArManifest {
  const parsed = publicManifestSchema.safeParse(value);
  if (!parsed.success) throw new PublicManifestError("invalid_response", "Получен некорректный AR manifest");
  return parsed.data;
}

export function manifestRefreshDelay(expiresAt: string, now = Date.now()) {
  const expires = Date.parse(expiresAt);
  if (!Number.isFinite(expires)) return 0;
  return Math.max(0, expires - now - 45_000);
}

export function isManifestFresh(manifest: PublicArManifest, now = Date.now()) {
  return manifestRefreshDelay(manifest.signedUrlsExpireAt, now) > 0;
}

function loadDemoManifest(publicSlug: string): PublicArManifest {
  if (publicSlug !== "demo" && !/^[a-f0-9]{36}$/.test(publicSlug)) {
    throw new PublicManifestError("not_found", "AR-фотография не найдена");
  }
  const base = new URL(import.meta.env.BASE_URL, window.location.origin).toString();
  const h264Video = new URL("../../../test-assets/fixtures/h264-aac.mp4", import.meta.url).toString();
  return {
    version: 1,
    title: "Демо AR Photo",
    // `test.mind` is compiled from public/test-assets/test.jpg. Keeping the
    // source pixel dimensions here is essential: MindAR's unit-wide anchor
    // must receive the same aspect ratio as the image it tracks.
    marker: { width: 2742, height: 1542, aspectRatio: 2742 / 1542 },
    behavior: { autoplay: true, loop: true, markerLost: "pause_hide", audioDefault: "muted" },
    fallbackEnabled: true,
    assets: {
      trackingAssetUrl: new URL("test-assets/test.mind", base).toString(),
      videoUrl: h264Video,
      posterUrl: new URL("test-assets/test.jpg", base).toString(),
    },
    signedUrlsExpireAt: new Date(Date.now() + 300_000).toISOString(),
  };
}

function loadShowcaseManifest(kinder: boolean): PublicArManifest {
  const base = new URL(import.meta.env.BASE_URL, window.location.origin);
  return {
    version: 1,
    title: "KHANZAMA · демонстрационный пример",
    marker: kinder ? { width: kinderShowcase.width, height: kinderShowcase.height, aspectRatio: kinderShowcase.width / kinderShowcase.height } : { width: 720, height: 1080, aspectRatio: 2 / 3 },
    behavior: { autoplay: true, loop: true, markerLost: "pause_hide", audioDefault: "muted" },
    fallbackEnabled: true,
    assets: {
      trackingAssetUrl: new URL(kinder ? kinderShowcase.target : "demo/example.mind", base).toString(),
      videoUrl: new URL(kinder ? kinderShowcase.video : "demo/example.mp4", base).toString(),
      posterUrl: new URL(kinder ? kinderShowcase.image : "demo/example.jpg", base).toString(),
    },
    signedUrlsExpireAt: new Date(Date.now() + 300_000).toISOString(),
  };
}
