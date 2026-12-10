export type ArRecording = {
  blob: Blob;
  durationMs: number;
  extension: "mp4" | "webm";
};

export type ArRecordingEngine = {
  readonly supported: boolean;
  readonly active: boolean;
  drawFrame(): void;
  start(): Promise<void>;
  stop(): Promise<ArRecording>;
  dispose(): void;
};

export function preferredRecordingMimeType(recorder = globalThis.MediaRecorder) {
  if (!recorder) return null;
  const candidates = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  return candidates.find((candidate) => recorder.isTypeSupported(candidate)) ?? "";
}

export function recordingCanvasSize(viewportWidth: number, viewportHeight: number, pixelRatio = 1) {
  const safeWidth = Math.max(1, viewportWidth);
  const safeHeight = Math.max(1, viewportHeight);
  const longest = Math.max(safeWidth, safeHeight);
  const scale = Math.min(1920, Math.max(720, longest * Math.min(pixelRatio, 2))) / longest;
  const even = (value: number) => Math.max(2, 2 * Math.round((value * scale) / 2));
  return { width: even(safeWidth), height: even(safeHeight) };
}

export function createArRecordingEngine(options: {
  cameraVideo: HTMLVideoElement;
  rendererCanvas: HTMLCanvasElement;
  playbackVideo: HTMLVideoElement;
}): ArRecordingEngine {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { alpha: false });
  const mimeType = preferredRecordingMimeType();
  const supported = Boolean(
    context &&
    mimeType !== null &&
    typeof canvas.captureStream === "function" &&
    typeof AudioContext === "function" &&
    typeof globalThis.MediaRecorder === "function",
  );
  let recorder: MediaRecorder | null = null;
  let outputStream: MediaStream | null = null;
  let chunks: Blob[] = [];
  let startedAt = 0;

  let audio: AudioContext | null = null;
  let mix: MediaStreamAudioDestinationNode | null = null;
  let disposed = false;
  let starting = false;

  // The recorder keeps one output size for the entire clip. Fit the live AR
  // viewport inside it if the phone rotates while the recorder is running.
  const paint = () => {
    if (!context) return;
    const stage = options.rendererCanvas;
    const w = stage.clientWidth,
      h = stage.clientHeight;
    if (!w || !h) return;
    const scale = Math.min(canvas.width / w, canvas.height / h);
    context.fillStyle = "black";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.save();
    try {
      context.translate((canvas.width - w * scale) / 2, (canvas.height - h * scale) / 2);
      context.scale(scale, scale);
      drawVideoCover(context, options.cameraVideo, w, h);
      context.drawImage(stage, 0, 0, w, h);
    } finally {
      context.restore();
    }
  };

  return {
    get supported() {
      return supported;
    },
    get active() {
      return recorder?.state === "recording";
    },
    drawFrame() {
      if (recorder?.state === "recording") paint();
    },
    async start() {
      if (!supported || mimeType === null || disposed) {
        throw new DOMException("Screen recording unavailable", "NotSupportedError");
      }
      if (recorder || starting) throw new DOMException("Recording already active", "InvalidStateError");
      starting = true;
      try {
        if (!audio) {
          audio = new AudioContext();
          mix = audio.createMediaStreamDestination();
          const source = audio.createMediaElementSource(options.playbackVideo);
          source.connect(audio.destination);
          source.connect(mix);
        }
        await audio.resume();
        if (disposed || audio.state !== "running" || !mix) throw new Error("Recording audio unavailable");
        const size = recordingCanvasSize(
          options.rendererCanvas.clientWidth,
          options.rendererCanvas.clientHeight,
          window.devicePixelRatio || 1,
        );
        canvas.width = size.width;
        canvas.height = size.height;
        paint();
        chunks = [];
        outputStream = canvas.captureStream(30);
        const track = mix.stream.getAudioTracks()[0];
        if (!track || track.readyState !== "live") throw new Error("Recording audio unavailable");
        outputStream.addTrack(track.clone());
        recorder = new MediaRecorder(outputStream, {
          ...(mimeType ? { mimeType } : {}),
          videoBitsPerSecond: 8_000_000,
          audioBitsPerSecond: 192_000,
        });
        recorder.ondataavailable = (event) => {
          if (event.data.size) chunks.push(event.data);
        };
        startedAt = performance.now();
        recorder.start(500);
      } catch (error) {
        outputStream?.getTracks().forEach((track) => track.stop());
        outputStream = null;
        recorder = null;
        throw error;
      } finally {
        starting = false;
      }
    },
    stop() {
      if (!recorder || recorder.state !== "recording") {
        return Promise.reject(new DOMException("Recording is not active", "InvalidStateError"));
      }
      const currentRecorder = recorder;
      const durationMs = Math.max(0, performance.now() - startedAt);
      return new Promise<ArRecording>((resolve, reject) => {
        currentRecorder.onerror = () => reject(new Error("Recording failed"));
        currentRecorder.onstop = () => {
          const type = currentRecorder.mimeType || mimeType || "video/webm";
          const extension = type.includes("mp4") ? "mp4" : "webm";
          const blob = new Blob(chunks, { type });
          outputStream?.getTracks().forEach((track) => track.stop());
          outputStream = null;
          recorder = null;
          resolve({ blob, durationMs, extension });
        };
        currentRecorder.stop();
      });
    },
    dispose() {
      disposed = true;
      mix?.stream.getTracks().forEach((track) => track.stop());
      if (audio) void audio.close().catch(() => undefined);
      if (recorder?.state === "recording") recorder.stop();
      outputStream?.getTracks().forEach((track) => track.stop());
      outputStream = null;
      recorder = null;
      chunks = [];
    },
  };
}

export async function saveArRecording(recording: ArRecording, title: string) {
  const fileName = `${safeFileName(title)}-ar.${recording.extension}`;
  const file = new File([recording.blob], fileName, { type: recording.blob.type });
  if (typeof navigator.share === "function" && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: "AR Photo" });
    return "shared" as const;
  }
  const url = URL.createObjectURL(recording.blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  return "downloaded" as const;
}

function drawVideoCover(context: CanvasRenderingContext2D, video: HTMLVideoElement, width: number, height: number) {
  const sourceWidth = video.videoWidth || width;
  const sourceHeight = video.videoHeight || height;
  const sourceAspect = sourceWidth / sourceHeight;
  const targetAspect = width / height;
  let sx = 0;
  let sy = 0;
  let sw = sourceWidth;
  let sh = sourceHeight;
  if (sourceAspect > targetAspect) {
    sw = sourceHeight * targetAspect;
    sx = (sourceWidth - sw) / 2;
  } else if (sourceAspect < targetAspect) {
    sh = sourceWidth / targetAspect;
    sy = (sourceHeight - sh) / 2;
  }
  context.drawImage(video, sx, sy, sw, sh, 0, 0, width, height);
}

function safeFileName(value: string) {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-zа-я0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "") || "ar-photo"
  );
}
