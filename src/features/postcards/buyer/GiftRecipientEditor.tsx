import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { Check, Film, Music2, Upload, Volume2 } from "lucide-react";
import { GiftGuide } from "../GiftGuide";
import { useGiftLibrary } from "./useGiftLibrary";
import GiftVideoCard from "../../../shared/ui/GiftVideoCard";
import { catalogMediaUrl, type GiftClip, type GiftSound } from "./giftMedia";

const movieTypes = "video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm";
const clock = (value: number) => {
  const total = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};
export function GiftClipPicker({
  clip,
  select,
  children,
}: {
  clip: GiftClip;
  select: (clip: GiftClip) => void;
  children?: ReactNode;
}) {
  const [player, setPlayer] = useState<{ id: string; kind: "video" | "audio" }>();
  const { items, failed, retry } = useGiftLibrary();
  const selectedIndex = items.findIndex((item) => item.id === clip.id);
  const actionIndex = Math.min(selectedIndex - (selectedIndex % 2) + 1, items.length - 1);
  function activate(item: GiftClip, kind: "video" | "audio") {
    select(item);
    setPlayer({ id: item.id, kind });
  }
  return (
    <section data-gift-guide="library" className="gift-recipient-picker" aria-label="Шаблоны видео">
      <h2>Выберите ролик или музыку</h2>
      <div className="gift-recipient-clips">
        {items.map((item, index) => (
          <Fragment key={item.id}>
            <article aria-label={item.title} className="gift-media-choice" data-selected={clip.id === item.id}>
              {item.kind === "video" ? (
                <GiftVideoCard
                  source={catalogMediaUrl(item, "mp4")}
                  title={item.title}
                  playLabel={"Посмотреть " + item.title}
                  active={player?.id === item.id && player.kind === "video"}
                  onActivate={() => activate(item, "video")}
                />
              ) : (
                <button
                  type="button"
                  className="gift-media-audio"
                  aria-label={"Послушать " + item.title}
                  onClick={() => activate(item, "audio")}
                >
                  <Music2 size={26} />
                </button>
              )}
              <button
                type="button"
                className="gift-media-name"
                aria-pressed={clip.id === item.id}
                onClick={() => {
                  select(item);
                  setPlayer(item.kind === "audio" ? { id: item.id, kind: "audio" } : undefined);
                }}
              >
                {clip.id === item.id && <Check size={14} aria-hidden="true" />}
                <span>{item.title}</span>
              </button>
            </article>
            {selectedIndex >= 0 && index === actionIndex && (
              <div className="gift-media-options">
                <strong>{clip.title}</strong>
                {player?.id === clip.id && player.kind === "audio" ? (
                  <audio
                    controls
                    autoPlay
                    key={clip.id}
                    className="gift-recipient-player"
                    src={catalogMediaUrl(clip, "m4a")}
                    aria-label={"Послушать: " + clip.title}
                  />
                ) : (
                  <button type="button" className="btn btn-ghost" onClick={() => activate(clip, "audio")}>
                    <Volume2 size={16} />
                    Послушать музыку
                  </button>
                )}
                {children}
              </div>
            )}
          </Fragment>
        ))}
      </div>
      {selectedIndex < 0 && children}
      {failed && (
        <p role="status">
          Библиотека временно недоступна.{" "}
          <button type="button" onClick={() => void retry()}>
            Повторить
          </button>
        </p>
      )}
    </section>
  );
}

// Render five small stills locally; uploaded source images never become standalone server assets.
function Filmstrip({ url, duration }: { url: string; duration: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !duration || !url.startsWith("blob:")) return;
    const source = document.createElement("video");
    source.muted = true;
    source.playsInline = true;
    source.preload = "auto";
    let i = 0;
    ctx.clearRect(0, 0, 320, 44);
    const seek = () => {
      source.currentTime = ((i + 0.5) * duration) / 5;
    };
    source.onloadeddata = seek;
    source.onseeked = () => {
      if (!source.videoWidth || !source.videoHeight) return;
      const scale = Math.max(64 / source.videoWidth, 44 / source.videoHeight);
      const width = 64 / scale,
        height = 44 / scale;
      ctx.drawImage(
        source,
        (source.videoWidth - width) / 2,
        (source.videoHeight - height) / 2,
        width,
        height,
        i * 64,
        0,
        64,
        44,
      );
      i++;
      if (i < 5) seek();
    };
    source.src = url;
    return () => {
      source.onloadeddata = null;
      source.onseeked = null;
      source.removeAttribute("src");
      source.load();
    };
  }, [url, duration]);
  return <canvas className="gift-recipient-filmstrip" width="320" height="44" ref={canvas} aria-hidden="true" />;
}

// Keep waveform work bounded on phones. Larger files retain the named audio track.
function Waveform({ url }: { url: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context || !url.startsWith("blob:")) return;
    const controller = new AbortController();
    async function draw() {
      const response = await fetch(url, { signal: controller.signal });
      const blob = await response.blob();
      if (blob.size > 12 * 1024 * 1024 || controller.signal.aborted) return;
      const decoder = new OfflineAudioContext(1, 1, 8000);
      const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
      if (controller.signal.aborted || !audio.numberOfChannels) return;
      const samples = audio.getChannelData(0);
      const bins = 120;
      const peaks = Array.from({ length: bins }, (_, i) => {
        let peak = 0;
        const end = Math.floor(((i + 1) * samples.length) / bins);
        for (let j = Math.floor((i * samples.length) / bins); j < end; j += 4) {
          peak = Math.max(peak, Math.abs(samples[j]));
        }
        return peak;
      });
      const max = Math.max(0.01, ...peaks);
      context!.fillStyle = "#982754";
      peaks.forEach((peak, i) => {
        const height = Math.max(1, (peak / max) * 32);
        context!.fillRect(i * 3, (34 - height) / 2, 2, height);
      });
    }
    void draw().catch(() => {
      /* The track title remains available for unsupported codecs. */
    });
    return () => controller.abort();
  }, [url]);
  return <canvas aria-hidden="true" ref={canvas} width="360" height="34" className="gift-editor-wave" />;
}

type Sources = { picture: File | GiftClip; sound: GiftSound | "original" };
type Props = {
  editing: boolean;
  setEditing: (value: boolean) => void;
  clip: GiftClip;
  setClip: (clip: GiftClip) => void;
  disabled: boolean;
  prepare: (video: File | GiftClip, audio: GiftSound | "original") => Promise<boolean>;
  previewUrl?: string;
  duration?: number;
  onVideoError: () => void;
  onVideoReady: () => void;
};
export function GiftRecipientEditor({
  editing,
  setEditing,
  clip,
  setClip,
  disabled,
  prepare,
  previewUrl,
  duration = 0,
  onVideoError,
  onVideoReady,
}: Props) {
  const [chosen, setChosen] = useState<Sources>();
  const [ownVideo, setOwnVideo] = useState<File>();
  const [ownAudio, setOwnAudio] = useState<File>();
  const [playhead, setPlayhead] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const audioFile = useRef<HTMLInputElement>(null);
  const nextAudio = useRef<GiftSound | "original">("original");
  const [audioError, setAudioError] = useState("");
  const priorClip = useRef(clip);
  const catalogSound = { title: clip.title, clip };
  const sourceIsFile = chosen?.picture instanceof File;
  const appliedClip = chosen && !(chosen.picture instanceof File) ? chosen.picture : undefined;
  const catalogAudio =
    chosen?.sound === "original"
      ? appliedClip
      : chosen?.sound && "clip" in chosen.sound
        ? chosen.sound.clip
        : undefined;
  const ownTrack = ownAudio ?? ownVideo;
  function openFile(track: GiftSound | "original") {
    nextAudio.current = track;
    files.current?.click();
  }
  async function apply(picture: File | GiftClip, sound: GiftSound | "original") {
    if (disabled) return;
    const normal =
      sound !== "original" &&
      (("clip" in sound && !(picture instanceof File) && picture.id === sound.clip.id) ||
        ("file" in sound && sound.file === picture))
        ? "original"
        : sound;
    if (await prepare(picture, normal)) {
      if (picture instanceof File) setOwnVideo(picture);
      setChosen({ picture, sound: normal });
      setEditing(true);
      setPlayhead(0);
      setAudioError("");
    }
  }
  function keepTrack(): GiftSound | "original" {
    if (!chosen || chosen.sound !== "original") return chosen?.sound ?? "original";
    if (chosen.picture instanceof File) return { title: chosen.picture.name, file: chosen.picture };
    return { title: chosen.picture.title, clip: chosen.picture };
  }
  function ownPicture(track: GiftSound | "original") {
    if (ownVideo) void apply(ownVideo, track);
    else openFile(track);
  }
  const name = sourceIsFile ? (chosen!.picture as File).name : appliedClip?.title;
  const soundtrack = chosen?.sound === "original" ? name : chosen?.sound.title;
  return (
    <div className="gift-recipient-stage">
      <GiftGuide stage={editing && chosen && previewUrl ? "timeline" : "video"} />
      {editing && chosen && previewUrl ? (
        <>
          <video
            className="gift-recipient-preview"
            ref={video}
            key={previewUrl}
            src={previewUrl}
            controls
            playsInline
            preload="metadata"
            aria-label="Предпросмотр монтажа"
            onError={onVideoError}
            onLoadedData={onVideoReady}
            onTimeUpdate={(e) => setPlayhead(e.currentTarget.currentTime)}
          />
          <fieldset disabled={disabled} className="gift-recipient-switch" aria-label="Источник видео">
            <button type="button" aria-pressed={sourceIsFile} onClick={() => ownPicture(keepTrack())}>
              Моё видео
            </button>
            <button
              type="button"
              aria-pressed={!sourceIsFile}
              onClick={() => {
                if (clip.kind === "video") void apply(clip, keepTrack());
                else {
                  priorClip.current = clip;
                  setEditing(false);
                }
              }}
            >
              Видео из каталога
            </button>
          </fieldset>
          <div className="gift-editor-timeline" data-gift-guide="tracks">
            <div className="gift-editor-ruler" aria-hidden="true">
              {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
                <time key={fraction}>{clock(duration * fraction)}</time>
              ))}
            </div>
            <div className="gift-recipient-tracks">
              <div className="gift-recipient-track">
                <Film size={16} />
                <strong>Видео · {name}</strong>
                <Filmstrip key={previewUrl} url={previewUrl} duration={duration} />
              </div>
              <div className="gift-recipient-track">
                <Music2 size={16} />
                <strong>Звук · {soundtrack}</strong>
                <Waveform key={previewUrl} url={previewUrl} />
              </div>
              <i
                aria-hidden="true"
                className="gift-editor-playhead"
                style={{ left: (duration > 0 ? Math.min(1, playhead / duration) * 100 : 0) + "%" }}
              />
              <input
                type="range"
                className="gift-recipient-scrubber"
                aria-label="Позиция воспроизведения монтажа"
                min={0}
                max={duration}
                step=".01"
                value={Math.min(playhead, duration)}
                onChange={(e) => {
                  const time = Number(e.target.value);
                  if (video.current) video.current.currentTime = time;
                  setPlayhead(time);
                }}
              />
            </div>
          </div>
          <fieldset disabled={disabled} className="gift-recipient-switch" aria-label="Источник звука">
            <button
              type="button"
              aria-pressed={Boolean(catalogAudio)}
              onClick={() => void apply(chosen.picture, catalogSound)}
            >
              {clip.kind === "audio" ? "Музыка из библиотеки" : "Звук ролика"}
            </button>
            <button
              type="button"
              aria-pressed={!catalogAudio}
              onClick={() => {
                if (ownTrack)
                  void apply(
                    chosen.picture,
                    ownTrack === chosen.picture ? "original" : { file: ownTrack, title: ownTrack.name },
                  );
                else audioFile.current?.click();
              }}
            >
              Свой звук
            </button>
          </fieldset>
          <fieldset disabled={disabled} className="gift-recipient-actions">
            <button
              type="button"
              className="btn btn-ghost"
              data-gift-guide="replace"
              onClick={() => openFile(keepTrack())}
            >
              <Film size={16} />
              Заменить видео, оставить звук
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => audioFile.current?.click()}>
              <Music2 size={16} />
              Выбрать аудиофайл
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                priorClip.current = clip;
                setEditing(false);
              }}
            >
              Выбрать другой ролик
            </button>
          </fieldset>
        </>
      ) : (
        <>
          <GiftClipPicker clip={clip} select={setClip}>
            <fieldset data-gift-guide="choose" disabled={disabled} className="gift-recipient-actions">
              {clip.kind === "video" && (
                <button type="button" className="btn btn-primary" onClick={() => void apply(clip, "original")}>
                  <Film size={17} />
                  Взять ролик целиком
                </button>
              )}
              {chosen && clip.kind === "video" && (
                <button type="button" className="btn btn-ghost" onClick={() => void apply(clip, keepTrack())}>
                  Заменить видео, оставить звук
                </button>
              )}
              {chosen && clip.kind === "audio" && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void apply(chosen.picture, catalogSound)}
                >
                  Применить музыку к выбранному видео
                </button>
              )}
              <button type="button" className="btn btn-ghost" onClick={() => ownPicture(catalogSound)}>
                <Music2 size={17} />
                Моё видео с этим звуком
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => ownPicture("original")}>
                <Upload size={17} />
                Добавить своё видео
              </button>
              {chosen && (
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => {
                    setClip(priorClip.current);
                    setEditing(true);
                  }}
                >
                  Вернуться в редактор
                </button>
              )}
            </fieldset>
          </GiftClipPicker>
        </>
      )}
      <input
        hidden
        ref={files}
        type="file"
        aria-label="Видеофайл получателя"
        accept={movieTypes}
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void apply(file, nextAudio.current);
        }}
      />
      <input
        hidden
        ref={audioFile}
        type="file"
        aria-label="Своя звуковая дорожка"
        accept={"audio/*," + movieTypes}
        disabled={disabled}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file || !chosen) return;
          if (file.size > 100 * 1024 * 1024) {
            setAudioError("Выберите аудио или видео до 100 МБ.");
            return;
          }
          const track = { file, title: file.name };
          if (await prepare(chosen.picture, track)) {
            setOwnAudio(file);
            setChosen({ ...chosen, sound: track });
            setPlayhead(0);
            setAudioError("");
          }
        }}
      />
      {audioError && <p role="alert">{audioError}</p>}
    </div>
  );
}
