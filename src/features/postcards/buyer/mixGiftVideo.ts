import type { GiftViewport } from "./postcardBuyerApi";
// Record both audio sources into the exported movie so the viewer needs one file.
export async function mixGiftVideo(
  file: File,
  music: File | undefined,
  frame: File | undefined,
  volume: number,
  signal: AbortSignal,
  mixOriginal = true,
  speed = 1,
  quarterTurn = false,
  placement?: { image: HTMLImageElement; viewport: GiftViewport },
) {
  if (!placement && !quarterTurn && music && !frame && !mixOriginal && volume === 1 && speed === 1) {
    const { replaceGiftAudio } = await import("./replaceGiftAudio");
    const result = await replaceGiftAudio(file, music, signal);
    if (result) return result;
  }
  const mimeType = ["video/mp4", "video/webm;codecs=vp8,opus"].find(
    (type) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type),
  );
  if (!mimeType) throw new Error("Этот браузер не поддерживает монтаж видео.");
  const context = new AudioContext();
  const video = document.createElement("video");
  video.playsInline = true;
  video.preload = "auto";
  const audio = new Audio();
  const canvas = document.createElement("canvas");
  const urls: string[] = [];
  const local = (value: File) => {
    const url = URL.createObjectURL(value);
    urls.push(url);
    return url;
  };
  let stream: MediaStream | undefined;
  let raf = 0;
  let recorder: MediaRecorder | undefined;
  const timeout = AbortSignal.timeout(180000);
  const stop = AbortSignal.any([signal, timeout]);
  try {
    if (music && (music.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(music.name))) {
      const { Input, ALL_FORMATS, BlobSource } = await import("mediabunny");
      const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(music) });
      try {
        if (!(await input.getPrimaryAudioTrack())) throw new Error("В выбранном ролике нет звуковой дорожки.");
      } finally {
        input.dispose();
      }
    }
    await context.resume();
    video.src = local(file);
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("Не удалось открыть видео."));
      stop.addEventListener("abort", () => reject(stop.reason), { once: true });
      stop.throwIfAborted();
    });
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(2, Math.round((video.videoWidth * scale) / 2) * 2);
    canvas.height = Math.max(2, Math.round((video.videoHeight * scale) / 2) * 2);
    if (quarterTurn) [canvas.width, canvas.height] = [canvas.height, canvas.width];
    if (placement) {
      const ratio = Math.min(1, 640 / Math.max(placement.image.naturalWidth, placement.image.naturalHeight));
      canvas.width = Math.max(2, 2 * Math.round((placement.image.naturalWidth * ratio) / 2));
      canvas.height = Math.max(2, 2 * Math.round((placement.image.naturalHeight * ratio) / 2));
    }
    const overlay = new Image();
    if (frame) {
      overlay.src = local(frame);
      await overlay.decode();
    }
    const draw = canvas.getContext("2d")!;
    const paint = () => {
      if (placement) {
        const { image, viewport } = placement;
        draw.drawImage(image, 0, 0, canvas.width, canvas.height);
        const w = viewport.width * canvas.width,
          h = viewport.height * canvas.height;
        const scale = Math.min(w / video.videoWidth, h / video.videoHeight);
        const vw = video.videoWidth * scale,
          vh = video.videoHeight * scale;
        draw.drawImage(
          video,
          viewport.x * canvas.width + (w - vw) / 2,
          viewport.y * canvas.height + (h - vh) / 2,
          vw,
          vh,
        );
      } else if (quarterTurn) {
        draw.save();
        draw.translate(0, canvas.height);
        draw.rotate(-Math.PI / 2);
        draw.drawImage(video, 0, 0, canvas.height, canvas.width);
        draw.restore();
      } else draw.drawImage(video, 0, 0, canvas.width, canvas.height);
      if (frame) draw.drawImage(overlay, 0, 0, canvas.width, canvas.height);
      raf = requestAnimationFrame(paint);
    };
    const destination = context.createMediaStreamDestination();
    const original = context.createMediaElementSource(video);
    if (!music || mixOriginal) original.connect(destination);
    const gain = context.createGain();
    gain.gain.value = volume;
    if (music) {
      audio.src = local(music);
      audio.loop = true;
      context.createMediaElementSource(audio).connect(gain).connect(destination);
    }
    video.playbackRate = speed;
    audio.playbackRate = speed;
    paint();
    stream = canvas.captureStream(24);
    destination.stream.getAudioTracks().forEach((track) => stream!.addTrack(track));
    const encoder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 600000 });
    recorder = encoder;
    const chunks: Blob[] = [];
    await new Promise<void>((resolve, reject) => {
      stop.throwIfAborted();
      stop.addEventListener("abort", () => reject(stop.reason), { once: true });
      encoder.ondataavailable = (e) => chunks.push(e.data);
      encoder.onerror = () => reject(new Error("Не удалось сохранить монтаж."));
      encoder.onstop = () => resolve();
      video.onerror = audio.onerror = () => reject(new Error("Браузер не смог воспроизвести выбранную дорожку."));
      video.onended = () => encoder.stop();
      encoder.start();
      Promise.all([music ? audio.play() : Promise.resolve(), video.play()]).catch(reject);
    });
    return new File(chunks, mimeType.startsWith("video/mp4") ? "gift.mp4" : "gift.webm", {
      type: mimeType.split(";")[0],
    });
  } finally {
    video.onended = null;
    if (recorder?.state === "recording") recorder.stop();
    cancelAnimationFrame(raf);
    video.pause();
    audio.pause();
    stream?.getTracks().forEach((track) => track.stop());
    urls.forEach((url) => URL.revokeObjectURL(url));
    await context.close();
  }
}
