import { parseDiagnosticQr } from "./diagnosticQr";
import jsQR from "jsqr";
import { abortable, prepareArCamera } from "./arCameraSession";

const SCAN_INTERVAL_MS = 120;
const MAX_SCAN_WIDTH = 720;

export function publicSlugFromQr(value: string) {
  try {
    const url = new URL(value, window.location.origin);
    const segments = url.pathname.split("/").filter(Boolean);
    const arIndex = segments.lastIndexOf("ar");
    if (arIndex < 0 || arIndex + 1 >= segments.length) return null;
    return decodeURIComponent(segments[arIndex + 1] ?? "");
  } catch {
    return null;
  }
}

export function matchesPublicProjectQr(value: string, publicSlug: string) {
  return publicSlugFromQr(value) === publicSlug;
}

export async function startQrCamera(video: HTMLVideoElement, signal?: AbortSignal, retryBusyCamera = false) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new DOMException("Camera unavailable", "NotFoundError");
  }
  const lifetime = new AbortController();
  const abort = () => lifetime.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timer = window.setTimeout(
    () => lifetime.abort(new DOMException("Camera startup timed out", "TimeoutError")),
    30_000,
  );
  try {
    const start = () =>
      prepareArCamera({
        video,
        signal: lifetime.signal,
        constraints: {
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920, max: 1920 },
            height: { ideal: 1080, max: 1080 },
            frameRate: { ideal: 30, max: 30 },
          },
        },
      });
    try {
      return await start();
    } catch (error) {
      // Safari may still be releasing the system QR camera.
      if (
        !retryBusyCamera ||
        !(error instanceof DOMException) ||
        !["NotReadableError", "TrackStartError"].includes(error.name)
      )
        throw error;
      await abortable(new Promise<void>((resolve) => setTimeout(resolve, 500)), lifetime.signal);
      return await start();
    }
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export function waitForMatchingProjectQr(
  video: HTMLVideoElement,
  publicSlug: string,
  options: { signal?: AbortSignal; onMismatch?(value: string): void } = {},
) {
  return waitForQr(video, {
    signal: options.signal,
    accept: (value) => (matchesPublicProjectQr(value, publicSlug) ? value : null),
    onRejected: options.onMismatch,
  });
}

export function waitForPublicProjectQr(
  video: HTMLVideoElement,
  options: { signal?: AbortSignal; onInvalid?(value: string): void } = {},
) {
  return waitForQr(video, {
    signal: options.signal,
    accept: (value) => {
      const card = parseDiagnosticQr(value, window.location.origin, import.meta.env.BASE_URL);
      if (card?.kind === "card") return card;
      const id = publicSlugFromQr(value);
      return id ? { kind: "ar" as const, id } : null;
    },
    onRejected: options.onInvalid,
  });
}

export function waitForQr<T>(
  video: HTMLVideoElement,
  options: { signal?: AbortSignal; accept(value: string): T | null; onRejected?(value: string): void },
) {
  return new Promise<T>((resolve, reject) => {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) {
      reject(new DOMException("QR scanner unavailable", "NotSupportedError"));
      return;
    }
    let animationFrame = 0;
    let lastScan = 0;
    let lastDetailedScan = 0;
    let detailPass = 0;
    let settled = false;

    const finish = (error?: unknown, value?: T) => {
      if (settled) return;
      settled = true;
      window.cancelAnimationFrame(animationFrame);
      options.signal?.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(value as T);
    };
    const abort = () => finish(new DOMException("QR scan cancelled", "AbortError"));
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) {
      abort();
      return;
    }

    const scan = (time: number) => {
      if (settled) return;
      animationFrame = window.requestAnimationFrame(scan);
      if (time - lastScan < SCAN_INTERVAL_MS || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      lastScan = time;
      const sourceWidth = video.videoWidth;
      const sourceHeight = video.videoHeight;
      if (!sourceWidth || !sourceHeight) return;
      // Periodically retain finer print detail and boost contrast for small
      // QR labels. Most frames use the cheaper preview resolution.
      const detailed = time - lastDetailedScan >= 650;
      if (detailed) lastDetailedScan = time;
      const scale = Math.min(
        1,
        (detailed ? 1920 : MAX_SCAN_WIDTH) / Math.max(sourceWidth, detailed ? sourceHeight : 0),
      );
      canvas.width = Math.max(1, Math.round(sourceWidth * scale));
      canvas.height = Math.max(1, Math.round(sourceHeight * scale));
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      if (detailed) {
        const threshold = [96, 128, 160][detailPass++ % 3];
        for (let i = 0; i < pixels.data.length; i += 4) {
          const value = pixels.data[i] > threshold ? 255 : 0;
          pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
        }
      }
      const result = jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: "attemptBoth" });
      if (!result?.data) return;
      const accepted = options.accept(result.data);
      if (accepted) finish(undefined, accepted);
      else options.onRejected?.(result.data);
    };
    animationFrame = window.requestAnimationFrame(scan);
  });
}

export function stopMediaStream(stream?: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}
