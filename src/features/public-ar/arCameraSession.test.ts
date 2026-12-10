import { describe, expect, it, vi } from "vitest";
import { constructWithManagedResize, prepareArCamera, primaryRearCamera, waitForCameraFrame } from "./arCameraSession";

function readyVideo() {
  const video = document.createElement("video");
  Object.defineProperties(video, {
    videoWidth: { value: 720, configurable: true },
    videoHeight: { value: 1280, configurable: true },
    readyState: { value: 2, configurable: true },
  });
  vi.spyOn(video, "play").mockResolvedValue();
  return video;
}
function camera() {
  const stop = vi.fn();
  return { stream: { getTracks: () => [{ stop }] } as unknown as MediaStream, stop };
}

describe("AR camera lifecycle", () => {
  it("hands the QR stream to a full-screen camera video without another permission request or metadata event", async () => {
    const { stream, stop } = camera();
    const video = readyVideo();
    const lifetime = new AbortController();
    await prepareArCamera({ video, stream, constraints: {}, signal: lifetime.signal });
    expect(video.srcObject).toBe(stream);
    expect(video.style.width).toBe("100%");
    expect(video.style.height).toBe("100%");
    expect(video.muted && video.playsInline).toBe(true);
    expect(video.width).toBe(720);
    expect(video.height).toBe(1280);
    expect(stop).not.toHaveBeenCalled();
    lifetime.abort();
    expect(stop).toHaveBeenCalledOnce();
    expect(video.srcObject).toBeNull();
  });

  it("waits for usable pixels when metadata initially reports zero dimensions", async () => {
    vi.useFakeTimers();
    try {
      const video = readyVideo();
      Object.defineProperty(video, "videoWidth", { value: 0, configurable: true });
      const done = vi.fn();
      const waiting = waitForCameraFrame(video, new AbortController().signal).then(done);
      await vi.advanceTimersByTimeAsync(32);
      expect(done).not.toHaveBeenCalled();
      Object.defineProperty(video, "videoWidth", { value: 720 });
      await vi.advanceTimersByTimeAsync(32);
      await waiting;
      expect(done).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("releases a camera granted after cancellation and permits a clean retry", async () => {
    const { stream, stop } = camera();
    let grant!: (stream: MediaStream) => void;
    const devices = {
      getUserMedia: vi.fn(
        () =>
          new Promise<MediaStream>((resolve) => {
            grant = resolve;
          }),
      ),
    };
    vi.stubGlobal("navigator", { mediaDevices: devices });
    try {
      const lifetime = new AbortController();
      const pending = prepareArCamera({ video: readyVideo(), constraints: {}, signal: lifetime.signal });
      const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
      lifetime.abort();
      await rejected;
      grant(stream);
      await Promise.resolve();
      expect(stop).toHaveBeenCalledOnce();
      const next = camera();
      await prepareArCamera({
        video: readyVideo(),
        stream: next.stream,
        constraints: {},
        signal: new AbortController().signal,
      });
      expect(next.stop).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("preserves permission errors and restores the browser event API after construction fails", async () => {
    const video = readyVideo();
    vi.mocked(video.play).mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    const { stream, stop } = camera();
    await expect(
      prepareArCamera({ video, stream, constraints: {}, signal: new AbortController().signal }),
    ).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(stop).toHaveBeenCalledOnce();
    const original = window.addEventListener;
    expect(() =>
      constructWithManagedResize(() => {
        throw new Error("WebGL");
      }),
    ).toThrow("WebGL");
    expect(window.addEventListener).toBe(original);
  });
});

describe("physical rear camera selection", () => {
  it("does not select virtual, telephoto, macro or ultrawide lenses or guess unnamed cameras", () => {
    const names = [
      "Back Triple Camera",
      "Back Ultra Wide Camera",
      "Back Telephoto Camera",
      "Front Camera",
      "Back Camera",
    ];
    expect(
      primaryRearCamera(names.map((label, index) => ({ kind: "videoinput", label, deviceId: String(index) })))
        ?.deviceId,
    ).toBe("4");
    expect(primaryRearCamera([{ kind: "videoinput", label: "", deviceId: "0" }])).toBeUndefined();
    expect(primaryRearCamera([{ kind: "videoinput", label: "Задняя камера", deviceId: "main" }])?.deviceId).toBe(
      "main",
    );
  });

  it("selects the physical lens before displaying video, resets supported zoom and reuses it for AR", async () => {
    const main = {
      stop: vi.fn(),
      getSettings: () => ({ deviceId: "main" }),
      getCapabilities: () => ({ zoom: { min: 1, max: 5 }, focusMode: ["single-shot", "continuous"] }),
      applyConstraints: vi.fn().mockResolvedValue(undefined),
    };
    const stream = (track: unknown) =>
      ({ getTracks: () => [track], getVideoTracks: () => [track] }) as unknown as MediaStream;
    const mainStream = stream(main);
    const getUserMedia = vi.fn().mockResolvedValueOnce(mainStream);
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: "videoinput", label: "Back Triple Camera", deviceId: "triple" },
          { kind: "videoinput", label: "Back Camera", deviceId: "main" },
        ]),
      },
    });
    try {
      const video = readyVideo(),
        lifetime = new AbortController();
      const selected = await prepareArCamera({
        video,
        signal: lifetime.signal,
        constraints: { audio: false, video: { facingMode: { ideal: "environment" } } },
      });
      expect(selected).toBe(mainStream);
      expect(main.stop).not.toHaveBeenCalled();
      expect(getUserMedia.mock.calls[0][0].video.deviceId).toEqual({ ideal: "main" });
      expect(main.applyConstraints).toHaveBeenCalledWith({ advanced: [{ zoom: 1 }, { focusMode: "single-shot" }] });
      expect(video.srcObject).toBe(mainStream);
      await prepareArCamera({ video: readyVideo(), stream: selected, signal: lifetime.signal, constraints: {} });
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(main.applyConstraints).toHaveBeenCalledOnce();
      lifetime.abort();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("never opens a camera if cancelled while device enumeration is pending", async () => {
    const { stream, stop } = camera();
    let finish!: (devices: MediaDeviceInfo[]) => void;
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue(stream),
        enumerateDevices: () =>
          new Promise<MediaDeviceInfo[]>((resolve) => {
            finish = resolve;
          }),
      },
    });
    try {
      const lifetime = new AbortController();
      const pending = prepareArCamera({
        video: readyVideo(),
        signal: lifetime.signal,
        constraints: { video: { facingMode: "environment" } },
      });
      const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
      await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
      lifetime.abort();
      expect(stop).not.toHaveBeenCalled();
      finish([]);
      await rejected;
      expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
