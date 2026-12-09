import { stopCameraStream } from "./arCameraSession";

let pending: { slug: string; stream: MediaStream; timer: number } | undefined;

export function offerScannedCamera(slug: string, stream: MediaStream) {
  discard();
  pending = { slug, stream, timer: window.setTimeout(discard, 10_000) };
}

function discard() {
  if (!pending) return;
  window.clearTimeout(pending.timer);
  stopCameraStream(pending.stream);
  pending = undefined;
}

export function takeScannedCamera(slug: string) {
  if (!pending || pending.slug !== slug) return null;
  window.clearTimeout(pending.timer);
  const stream = pending.stream;
  pending = undefined;
  return stream;
}
