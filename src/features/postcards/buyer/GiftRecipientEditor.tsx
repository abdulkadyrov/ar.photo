import { type ReactNode, useEffect, useRef, useState } from "react";
import { Check, Film, Gauge, Image as PhotoIcon, Music2 } from "lucide-react";
import { useGiftLibrary } from "./useGiftLibrary";
import GiftVideoCard from "../../../shared/ui/GiftVideoCard";
import { catalogMediaUrl, type GiftClip, type GiftSound } from "./giftMedia";
import { GiftFrame } from "./GiftFrame";
import { defaultGiftViewport } from "./postcardBuyerApi";
import type { GiftViewport } from "./postcardBuyerApi";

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
  const { items, failed, retry } = useGiftLibrary();
  return (
    <section className="gift-recipient-picker" aria-label="Шаблоны видео">
      <h2>Выберите ролик или музыку</h2>
      <div className="gift-recipient-clips">
        {items.map((item) => (
          <article
            key={item.id}
            aria-label={item.title}
            className="gift-media-choice"
            data-selected={clip.id === item.id}
          >
            {item.kind === "video" ? (
              <GiftVideoCard
                source={catalogMediaUrl(item, "mp4")}
                title={item.title}
                selectionOnly
                active={false}
                onActivate={() => select(item)}
                playLabel={"Выбрать ролик " + item.title}
              />
            ) : (
              <button
                type="button"
                className="gift-media-audio"
                aria-label={"Выбрать музыку " + item.title}
                onClick={() => select(item)}
              >
                <Music2 size={26} />
              </button>
            )}
            <button
              type="button"
              className="gift-media-name"
              aria-pressed={clip.id === item.id}
              onClick={() => select(item)}
            >
              {clip.id === item.id && <Check size={14} />}
              <span>{item.title}</span>
            </button>
          </article>
        ))}
      </div>
      {clip.kind === "audio" && (
        <audio
          controls
          key={clip.id}
          className="gift-recipient-player"
          src={catalogMediaUrl(clip, "m4a")}
          aria-label={"Выбранная музыка: " + clip.title}
        />
      )}
      {children && <div className="gift-media-options">{children}</div>}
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
  format?: string;
  widthMm?: number;
  artwork?: string | null;
  viewport: GiftViewport;
  onViewport: (value: GiftViewport) => void;
  permission?: ReactNode;
  prepare: (video: File | GiftClip, audio: GiftSound | "original", speed?: number) => Promise<boolean>;
  previewUrl?: string;
  duration?: number;
  onVideoError: () => void;
  onVideoReady: () => void;
};
export function GiftRecipientEditor({
  editing,
  format, widthMm, artwork,
  viewport,
  onViewport,
  permission,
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
  const [tool, setTool] = useState("Фото");
  const [speed, setSpeed] = useState(1);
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
  function openFile(track: GiftSound | "original") {
    nextAudio.current = track;
    files.current?.click();
  }
  async function apply(picture: File | GiftClip, sound: GiftSound | "original", rate = speed) {
    if (disabled) return;
    const normal =
      sound !== "original" &&
      (("clip" in sound && !(picture instanceof File) && picture.id === sound.clip.id) ||
        ("file" in sound && sound.file === picture))
        ? "original"
        : sound;
    if (await prepare(picture, normal, rate)) {
      setSpeed(rate);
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
  const name = sourceIsFile ? (chosen!.picture as File).name : appliedClip?.title;
  const soundtrack = chosen?.sound === "original" ? name : chosen?.sound.title;
  return (
    <div className="gift-recipient-stage">
      {editing && chosen && previewUrl ? (
        <>
          <GiftFrame
            key={previewUrl}
            format={format} widthMm={widthMm} artwork={artwork}
            source={previewUrl}
            viewport={viewport}
            onViewport={disabled ? undefined : onViewport}
            videoRef={video}
            onTime={setPlayhead}
            onReady={onVideoReady}
            onError={onVideoError}
          />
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
          <div className="gift-tool-rail" role="group" aria-label="Инструменты монтажа">
            {[
              { label: "Фото", icon: PhotoIcon },
              { label: "Звук", icon: Music2 },
              { label: "Видео", icon: Film },
              { label: "Скорость", icon: Gauge },
            ].map(({ label, icon: Icon }) => (
              <button key={label} type="button" aria-pressed={tool === label} onClick={() => setTool(label)}>
                <Icon size={18} />
                {label}
              </button>
            ))}
          </div>
          <fieldset className="gift-tool-panel" disabled={disabled} aria-label={tool}>
            {tool === "Фото" && (
              <>
                {(["width", "height"] as const).map((axis) => (
                  <label key={axis}>
                    {axis === "width" ? "Ширина видео" : "Высота видео"}
                    <input
                      type="range"
                      min=".08"
                      max="1"
                      step=".01"
                      value={viewport[axis]}
                      onChange={(e) => {
                        const value = Number(e.target.value);
                        onViewport({
                          ...viewport,
                          [axis]: value,
                          [axis === "width" ? "x" : "y"]: Math.min(viewport[axis === "width" ? "x" : "y"], 1 - value),
                        });
                      }}
                    />
                  </label>
                ))}
                <button type="button" onClick={() => onViewport(defaultGiftViewport)}>
                  По центру
                </button>
                <button type="button" onClick={() => onViewport({ x: 0, y: 0, width: 1, height: 1 })}>
                  На всё фото
                </button>
              </>
            )}
            {tool === "Видео" && (
              <>
                <button type="button" onClick={() => openFile(keepTrack())}>
                  Видео с устройства
                </button>
                <button
                  type="button"
                  onClick={() => {
                    priorClip.current = clip;
                    setEditing(false);
                  }}
                >
                  Видео из библиотеки
                </button>
              </>
            )}
            {tool === "Звук" && (
              <>
                <button type="button" onClick={() => audioFile.current?.click()}>
                  Загрузить звук
                </button>
                <button
                  type="button"
                  onClick={() => {
                    priorClip.current = clip;
                    setEditing(false);
                  }}
                >
                  Выбрать из библиотеки
                </button>
                <button type="button" onClick={() => void apply(chosen.picture, "original")}>
                  Исходный звук
                </button>
              </>
            )}
            {tool === "Скорость" &&
              [0.5, 1, 1.5, 2].map((rate) => (
                <button
                  type="button"
                  aria-pressed={rate === speed}
                  key={rate}
                  onClick={() => void apply(chosen.picture, chosen.sound, rate)}
                >
                  {String(rate).replace(".", ",")}×
                </button>
              ))}
          </fieldset>
          {permission}
        </>
      ) : (
        <GiftClipPicker clip={clip} select={setClip}>
          {clip.kind === "video" && (
            <GiftFrame
              key={clip.id}
              format={format} widthMm={widthMm} artwork={artwork}
              source={catalogMediaUrl(clip, "mp4")}
              viewport={viewport}
              onViewport={disabled ? undefined : onViewport}
            />
          )}
          {permission}
          <fieldset disabled={disabled} className="gift-recipient-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                if (chosen && tool === "Звук") void apply(chosen.picture, catalogSound);
                else if (clip.kind === "video") void apply(clip, chosen ? keepTrack() : "original");
                else if (chosen) void apply(chosen.picture, catalogSound);
                else openFile(catalogSound);
              }}
            >
              Продолжить в редакторе
            </button>
            {!chosen && clip.kind === "video" && (
              <button type="button" className="btn btn-ghost" onClick={() => openFile("original")}>
                Видео с устройства
              </button>
            )}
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
          if (await prepare(chosen.picture, track, speed)) {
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
