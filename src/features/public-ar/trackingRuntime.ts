export function loadTrackingRuntime() {
  return Promise.all([import("mind-ar/dist/mindar-image-three.prod.js"), import("three")]);
}
