import { createHybridPlanarTracker } from "./hybridPlanarTracking";
import type { GrayFrame } from "./opticalFlow";
import { createVideoFrameClock } from "./videoFrameClock";
import type * as Three from "three";
import { installAlbumCandidateSearch, type FeaturePoint } from "./albumCandidateSearch";
import {
  createCornerFilter,
  cornerProjectionMatrix,
  estimatePlanarObservation,
  partialPoseFollows,
  stabilizePartialPose,
  PLANAR_HOLD_MS,
  type Point2,
  type Quad,
} from "./planarTracking";

// Adapter boundary for pinned MindAR 1.2.5. Keep observation access here, rather
// than deriving the corners from its ambiguous, assumed-focal-length 3D pose.
type Controller = {
  inputWidth: number;
  inputHeight: number;
  markerDimensions?: [number, number][];
  addImageTargets(url: string): Promise<unknown>;
  addImageTargetsFromBuffer(buffer: ArrayBuffer): unknown;
  dummyRun(input: HTMLVideoElement): unknown;
  _trackAndUpdate?: (input: unknown, pose: unknown, index: number) => Promise<unknown>;
  _workerMatch?: (points: FeaturePoint[], indices: number[]) => Promise<unknown>;
  inputLoader?: { loadInput(input: HTMLVideoElement): object };
  tracker?: { track(input: unknown, pose: unknown, index: number): { worldCoords: Point2[]; screenCoords: Point2[] } };
};
export type PlanarObservation = {
  corners: Quad;
  partial?: boolean;
  continuousFlow?: boolean;
  // Availability controls the existing loss grace period; capture controls
  // filter cadence and duplicate detection. They are different clocks.
  time: number;
  frameTime?: number;
  input: { width: number; height: number };
  aspect: number;
};

export function installPlanarObservations(
  runtime: { video?: HTMLVideoElement },
  signal: AbortSignal,
  skipWarmup: boolean,
  onError?: (error: unknown) => void,
  allowPartial = false,
  hybridFlow = false,
  playingOnAndroid?: () => boolean,
) {
  let controller: Controller | undefined;
  const observations = new Map<number, PlanarObservation>();
  Object.defineProperty(runtime, "controller", {
    configurable: true,
    get: () => controller,
    set(next: Controller) {
      controller = next;
      // MindAR starts another GPU pass on each display refresh, including
      // duplicate camera frames on 90/120 Hz screens. Yield after a successful
      // pose solve while the decoder is active. Slow solves use up that budget.
      if (playingOnAndroid && next._trackAndUpdate) {
        const solve = next._trackAndUpdate.bind(next);
        next._trackAndUpdate = async (input, pose, index) => {
          const started = performance.now();
          const result = await solve(input, pose, index);
          if (result != null && !signal.aborted && playingOnAndroid()) {
            const delay = Math.min(35, 50 - (performance.now() - started));
            if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
          }
          return result;
        };
      }
      if (skipWarmup) next.dummyRun = () => undefined;
      next.addImageTargets = async (url) => {
        try {
          const response = await fetch(url, { signal });
          if (!response.ok) throw new DOMException("Tracking data unavailable", "NetworkError");
          const buffer = await response.arrayBuffer();
          signal.throwIfAborted();
          const result = next.addImageTargetsFromBuffer(buffer);
          installAlbumCandidateSearch(next, result);
          const tracker = next.tracker;
          if (!tracker) throw new Error("MindAR observation contract unavailable");
          const capturedAt = new WeakMap<object, number>();
          const capturedFrames = new WeakMap<object, GrayFrame>();
          const hybrids = new Map<number, ReturnType<typeof createHybridPlanarTracker>>();
          const captureCanvas = hybridFlow ? document.createElement("canvas") : null;
          const captureContext = captureCanvas?.getContext("2d", { willReadFrequently: true });
          let grayTime = -Infinity,
            gray: GrayFrame | undefined;
          signal.addEventListener(
            "abort",
            () => {
              hybrids.clear();
              gray = undefined;
              if (captureCanvas) captureCanvas.width = captureCanvas.height = 0;
            },
            { once: true },
          );
          if (next.inputLoader) {
            const load = next.inputLoader.loadInput.bind(next.inputLoader);
            let frameClock: ReturnType<typeof createVideoFrameClock> | undefined;
            let clockVideo: HTMLVideoElement | undefined;
            next.inputLoader.loadInput = (video) => {
              if (clockVideo !== video) {
                frameClock?.dispose();
                clockVideo = video;
                frameClock = createVideoFrameClock(video, signal);
              }
              const frameTime = frameClock!.read();
              const sourceWidth = video.videoWidth || (video instanceof HTMLCanvasElement ? video.width : 0);
              const sourceHeight = video.videoHeight || (video instanceof HTMLCanvasElement ? video.height : 0);
              if (captureCanvas && captureContext && frameTime !== grayTime && sourceWidth && sourceHeight) {
                const scale = Math.min(
                  360 / Math.min(sourceWidth, sourceHeight),
                  640 / Math.max(sourceWidth, sourceHeight),
                );
                const width = Math.round(sourceWidth * scale),
                  height = Math.round(sourceHeight * scale);
                if (captureCanvas.width !== width || captureCanvas.height !== height) {
                  captureCanvas.width = width;
                  captureCanvas.height = height;
                }
                captureContext.drawImage(video, 0, 0, width, height);
                const rgba = captureContext.getImageData(0, 0, width, height).data;
                const data = new Float32Array(width * height);
                for (let i = 0; i < data.length; i++)
                  data[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
                gray = { width, height, data };
                grayTime = frameTime;
              }
              const tensor = load(video);
              if (gray) capturedFrames.set(tensor, gray);
              capturedAt.set(tensor, frameTime);
              return tensor;
            };
          }
          const track = tracker.track.bind(tracker);
          tracker.track = (input, pose, index) => {
            const sample = track(input, pose, index);
            const dimensions = next.markerDimensions?.[index];
            observations.delete(index);
            if (dimensions && !signal.aborted) {
              const inputSize = { width: next.inputWidth, height: next.inputHeight };
              const estimate = estimatePlanarObservation(
                sample.worldCoords,
                sample.screenCoords,
                { width: dimensions[0], height: dimensions[1] },
                inputSize,
                allowPartial,
              );
              const rotated = isRotatedInput(runtime.video, inputSize);
              const reference = estimate
                ? rotated
                  ? (estimate.corners.map((p) => ({ x: p.y, y: 1 - p.x })) as Quad)
                  : estimate.corners
                : null;
              const object = input !== null && typeof input === "object" ? input : null;
              const frameTime = object ? (capturedAt.get(object) ?? performance.now()) : performance.now();
              const frame = object ? capturedFrames.get(object) : undefined;
              let corners = reference;
              let continuousFlow = false;
              if (hybridFlow && frame) {
                let hybrid = hybrids.get(index);
                if (!hybrid) {
                  hybrid = createHybridPlanarTracker();
                  hybrids.set(index, hybrid);
                }
                const result = hybrid.sample(frame, frameTime, reference);
                corners = result?.corners ?? null;
                continuousFlow = result?.source === "flow" && result.flowPoints >= 16;
              }
              if (corners)
                observations.set(index, {
                  corners,
                  continuousFlow,
                  partial: estimate?.partial,
                  time: performance.now(),
                  frameTime,
                  input: rotated ? { width: inputSize.height, height: inputSize.width } : inputSize,
                  aspect: dimensions[0] / dimensions[1],
                });
            }
            return sample;
          };
          // Three needs only dimensions. Do not retain a second full matching
          // dataset in the startup promise after the worker and index own it.
          return { dimensions: next.markerDimensions };
        } catch (error) {
          // The vendor uses an async Promise executor, which loses rejections.
          // Reject our cancellable startup boundary and leave its executor idle.
          onError?.(error);
          return new Promise<never>(() => undefined);
        }
      };
    },
  });
  return (index: number) => observations.get(index);
}

export function createPlanarAnchor(options: {
  three: typeof Three;
  anchor: { visible: boolean; onTargetUpdate?: () => void };
  scene: { add(object: unknown): void; remove(object: unknown): void };
  camera: Three.Camera;
  container: HTMLElement;
  readObservation(): PlanarObservation | undefined;
  isTracking(): boolean;
  onFound(): void;
  onLost(): void;
  now?: () => number;
}) {
  const now = options.now ?? (() => performance.now());
  const cornerFilter = createCornerFilter();
  const group = new options.three.Group();
  group.matrixAutoUpdate = false;
  group.visible = false;
  options.scene.add(group);
  let lastSample = -Infinity;
  let acceptedAt = -Infinity;
  let current: PlanarObservation | null = null;
  let lastObserved: Quad | null = null;
  let projected: PlanarObservation | null = null;
  let projectedWidth = 0;
  let projectedHeight = 0;
  const setVisible = (visible: boolean) => {
    if (group.visible === visible) return;
    group.visible = visible;
    if (visible) options.onFound();
    else options.onLost();
  };
  const updateMatrix = () => {
    if (!current) return;
    const width = options.container.clientWidth,
      height = options.container.clientHeight;
    if (!width || !height) return;
    if (current === projected && width === projectedWidth && height === projectedHeight) return;
    const clip = cornerProjectionMatrix(options.three, current.corners, current.aspect, current.input, {
      width,
      height,
    });
    if (!clip) return;
    group.matrix.multiplyMatrices(options.camera.projectionMatrixInverse, clip);
    projected = current;
    projectedWidth = width;
    projectedHeight = height;
  };
  const consumeObservation = () => {
    if (!options.anchor.visible) {
      cornerFilter.reset();
      acceptedAt = -Infinity;
      current = null;
      lastObserved = null;
      setVisible(false);
      return;
    }
    const sample = options.readObservation();
    if (!options.isTracking() || !sample || now() - sample.time > PLANAR_HOLD_MS) return;
    const frameTime = sample.frameTime ?? sample.time;
    if (frameTime <= lastSample) return;
    lastSample = frameTime;
    if (
      sample.partial &&
      (!group.visible ||
        !lastObserved ||
        now() - acceptedAt > PLANAR_HOLD_MS ||
        !cornerFilter.fresh(frameTime) ||
        !partialPoseFollows(lastObserved, sample.corners))
    )
      return;
    const measured =
      sample.partial && lastObserved
        ? stabilizePartialPose(lastObserved, sample.corners, sample.input)
        : sample.corners;
    if (!measured) return;
    const corners = cornerFilter.sample(measured, frameTime, sample.continuousFlow);
    if (!corners) return;
    acceptedAt = sample.time;
    lastObserved = measured;
    current = { ...sample, corners };
    updateMatrix();
    setVisible(true);
  };
  options.anchor.onTargetUpdate = consumeObservation;
  return {
    group,
    update() {
      // Feature coordinates are ready before the vendor awaits its worker's
      // 3D pose solve. Render them immediately for an acquired target, without
      // bypassing acquisition hysteresis or processing a sample twice.
      consumeObservation();
      if (now() - acceptedAt > PLANAR_HOLD_MS) {
        setVisible(false);
        current = null;
      } else updateMatrix(); // viewport changes do not require a new recognition
    },
    dispose() {
      options.anchor.onTargetUpdate = undefined;
      options.scene.remove(group);
      cornerFilter.reset();
    },
  };
}

function isRotatedInput(video: HTMLVideoElement | undefined, input: { width: number; height: number }) {
  return video?.width === input.height && video.height === input.width;
}
