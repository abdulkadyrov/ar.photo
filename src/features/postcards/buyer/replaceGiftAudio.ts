import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  Mp4OutputFormat,
  Output,
} from "mediabunny";

// Copy compressed pictures and sound separately. This path needs neither a playing
// tab nor a video encoder. Keep the chosen picture track's orientation and timing.
export async function replaceGiftAudio(picture: File, soundtrack: File, signal: AbortSignal) {
  const movie = new Input({ formats: ALL_FORMATS, source: new BlobSource(picture) });
  const song = new Input({ formats: ALL_FORMATS, source: new BlobSource(soundtrack) });
  try {
    if (!(await song.canRead()) || !(await movie.canRead())) return null;
    const audio = await song.getPrimaryAudioTrack();
    if (!audio) throw new Error("В выбранном файле нет звуковой дорожки.");
    const video = await movie.getPrimaryVideoTrack();
    if (!video) return null;
    const [vc, ac] = await Promise.all([video.getCodec(), audio.getCodec()]);
    if (vc !== "avc" || (ac !== "aac" && ac !== "mp3")) return null;
    const [videoStart, audioStart, videoEnd, audioEnd, vConfig, aConfig, rotation] = await Promise.all([
      video.getFirstTimestamp(),
      audio.getFirstTimestamp(),
      video.computeDuration(),
      audio.computeDuration(),
      video.getDecoderConfig(),
      audio.getDecoderConfig(),
      video.getRotation(),
    ]);
    const duration = videoEnd - videoStart,
      loop = audioEnd - audioStart;
    if (!Number.isFinite(duration) || !Number.isFinite(loop) || duration <= 0 || loop <= 0 || !vConfig || !aConfig)
      return null;
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat(), target });
    const pictures = new EncodedVideoPacketSource(vc),
      music = new EncodedAudioPacketSource(ac);
    output.addVideoTrack(pictures, { rotation });
    output.addAudioTrack(music);
    await output.start();
    try {
      for await (const packet of new EncodedPacketSink(video).packets()) {
        signal.throwIfAborted();
        await pictures.add(packet.clone({ timestamp: packet.timestamp - videoStart }), { decoderConfig: vConfig });
      }
      pictures.close();
      const audioPackets = new EncodedPacketSink(audio);
      for (let offset = 0; offset < duration; offset += loop) {
        for await (const packet of audioPackets.packets()) {
          signal.throwIfAborted();
          const timestamp = offset + packet.timestamp - audioStart;
          if (timestamp >= duration) break;
          await music.add(packet.clone({ timestamp, duration: Math.min(packet.duration, duration - timestamp) }), {
            decoderConfig: aConfig,
          });
        }
      }
      music.close();
      await output.finalize();
      return new File([target.buffer!], "gift.mp4", { type: "video/mp4" });
    } catch (error) {
      await output.cancel();
      throw error;
    }
  } finally {
    movie.dispose();
    song.dispose();
  }
}
