export const publicArCameraConstraints = Object.freeze({
  width: { ideal: 1280, max: 1280 },
  height: { ideal: 720, max: 720 },
  frameRate: { ideal: 30, max: 30 },
});

export function stopCameraStream(stream?: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

export function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Camera cancelled", "AbortError"));
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export async function prepareArCamera(options: {
  video: HTMLVideoElement;
  constraints: MediaStreamConstraints;
  signal: AbortSignal;
  stream?: MediaStream;
}) {
  const { video, signal } = options;
  signal.throwIfAborted();
  video.autoplay = true;
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.setAttribute("webkit-playsinline", "");
  Object.assign(video.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    objectFit: "cover",
    maxWidth: "none",
    zIndex: "0",
  });
  const requested = options.stream
    ? Promise.resolve(options.stream)
    : requestStableRearCamera(options.constraints, signal);
  // Permission prompts can resolve after navigation/timeout. Never leak that camera.
  void requested.then(
    (stream) => {
      if (signal.aborted) stopCameraStream(stream);
    },
    () => undefined,
  );
  const stream = await abortable(requested, signal);
  const stop = () => {
    stopCameraStream(stream);
    video.srcObject = null;
  };
  signal.addEventListener("abort", stop, { once: true });
  video.srcObject = stream;
  try {
    await abortable(video.play(), signal);
    await waitForCameraFrame(video, signal);
    video.width = video.videoWidth;
    video.height = video.videoHeight;
    return stream;
  } catch (error) {
    stop();
    throw error;
  }
}

export function waitForCameraFrame(video: HTMLVideoElement, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let frame = 0;
    const clean = () => {
      cancelAnimationFrame(frame);
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      clean();
      reject(signal.reason ?? new DOMException("Camera cancelled", "AbortError"));
    };
    const check = () => {
      if (signal.aborted) {
        abort();
        return;
      }
      if (video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        clean();
        resolve();
        return;
      }
      frame = requestAnimationFrame(check);
    };
    signal.addEventListener("abort", abort, { once: true });
    check();
  });
}

// MindAR 1.2.5 binds an unremovable resize listener in its constructor. We own
// viewport observation and teardown, so suppress only that synchronous listener.
export function constructWithManagedResize<T>(create: () => T): T {
  const add = window.addEventListener;
  window.addEventListener = ((
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) => {
    if (type !== "resize") add.call(window, type, listener, options);
  }) as typeof window.addEventListener;
  try {
    return create();
  } finally {
    window.addEventListener = add;
  }
}

// Device labels are localized and device order is not portable. Only select a
// positively identified ordinary rear lens; never guess by array index.
export function primaryRearCamera(devices: Pick<MediaDeviceInfo, "kind" | "label" | "deviceId">[]) {
  const rear = /back|rear|environment|задн|основн/i;
  const compoundOrSpecial =
    /ultra|tele|macro|dual|triple|front|depth|сверх|ультра|теле|макро|двойн|тройн|передн|фронт/i;
  return devices.find(
    (device) =>
      device.kind === "videoinput" &&
      device.deviceId &&
      rear.test(device.label) &&
      !compoundOrSpecial.test(device.label),
  );
}

async function requestStableRearCamera(constraints: MediaStreamConstraints, signal: AbortSignal) {
  const devices = navigator.mediaDevices;
  let active: MediaStream | undefined;
  const stop = () => stopCameraStream(active);
  signal.addEventListener("abort", stop, { once: true });
  const acquire = async (request: MediaStreamConstraints) => {
    signal.throwIfAborted();
    const stream = await devices.getUserMedia(request);
    if (signal.aborted) {
      stopCameraStream(stream);
      signal.throwIfAborted();
    }
    active = stream;
    return stream;
  };
  try {
    const video = typeof constraints.video === "object" ? constraints.video : {};
    const facing = video.facingMode;
    const rearRequested =
      facing === "environment" ||
      (typeof facing === "object" &&
        !Array.isArray(facing) &&
        (facing.ideal === "environment" || facing.exact === "environment"));
    // Prefer a known physical lens on the initial request. First-time visitors
    // may have no device labels yet; keep the stream granted by the browser.
    const available =
      !video.deviceId && typeof devices.enumerateDevices === "function" && rearRequested
        ? await devices.enumerateDevices().catch(() => [])
        : [];
    const primary = primaryRearCamera(available);
    const stream = primary
      ? await acquire({ ...constraints, video: { ...video, deviceId: { exact: primary.deviceId } } }).catch(
          (error: unknown) => {
            // An enumerated device can be unplugged before acquisition. Only
            // retry a failed selection; never release or switch a live camera.
            if (!(error instanceof DOMException) || !["NotFoundError", "OverconstrainedError"].includes(error.name))
              throw error;
            return acquire(constraints);
          },
        )
      : await acquire(constraints);
    const track = stream.getVideoTracks?.()[0];
    const capabilities = track?.getCapabilities?.() as
      | (MediaTrackCapabilities & {
          zoom?: { min: number; max: number };
          focusMode?: string[];
        })
      | undefined;
    const stableSettings: MediaTrackConstraintSet[] = [];
    if (capabilities?.zoom && capabilities.zoom.min <= 1 && capabilities.zoom.max >= 1) {
      stableSettings.push({ zoom: 1 } as MediaTrackConstraintSet);
    }
    const focus = capabilities?.focusMode;
    if (focus?.includes("single-shot")) {
      stableSettings.push({ focusMode: "single-shot" } as MediaTrackConstraintSet);
    } else if (focus?.includes("manual")) {
      const settings = track?.getSettings() as MediaTrackSettings & { focusDistance?: number };
      stableSettings.push({ focusMode: "manual", focusDistance: settings?.focusDistance } as MediaTrackConstraintSet);
    }
    if (stableSettings.length) await track?.applyConstraints({ advanced: stableSettings }).catch(() => undefined);
    signal.throwIfAborted();
    return stream;
  } catch (error) {
    stop();
    throw error;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
