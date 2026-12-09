import { flushSync } from "react-dom";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  FolderOpen,
  Pencil,
  Upload,
  Undo2,
  Redo2,
  Check,
  Film,
  Gauge,
  Image as PhotoIcon,
  Music2,
} from "lucide-react";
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
  const { items, groups, failed, retry } = useGiftLibrary();
  const [group, setGroup] = useState("all");
  const [orientation, setOrientation] = useState("all");
  const visible = items.filter(item => (group === "all" || (item.groupId ?? "none") === group)
    && (orientation === "all" || item.orientation === orientation));
  return (
    <section className="gift-recipient-picker" aria-label="Шаблоны видео">
      <h2>Выберите ролик или музыку</h2>
      <div className="gift-picker-filters">
        <div role="group" aria-label="Группа" className="gift-filter-row">
          {[{id:"all",name:"Все группы"}, ...groups, {id:"none",name:"Без группы"}].map(g =>
            <button type="button" key={g.id} aria-pressed={group === g.id} onClick={() => setGroup(g.id)}>{g.name}</button>
          )}
        </div>
        <div role="group" aria-label="Ориентация" className="gift-filter-row">
          {[["all","Любая"],["portrait","Вертикальная"],["landscape","Горизонтальная"],["square","Квадратная"]].map(([id,label]) =>
            <button type="button" key={id} title={label} aria-label={label} aria-pressed={orientation === id} onClick={() => setOrientation(id)}>
              {id === "all" ? "Любой формат" : <i aria-hidden="true" data-format={id} />}
            </button>
          )}
        </div>
      </div>
      {!visible.length && !failed && <p role="status">По этим фильтрам материалов нет.</p>}
      <div className="gift-recipient-clips">
        {visible.map((item) => (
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
  initialCatalog?: boolean;
  placement?: boolean;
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
  actions?: ReactNode;
  permission?: ReactNode;
  prepare: (
    video: File | GiftClip,
    audio: GiftSound | "original",
    speed?: number,
    quarterTurn?: boolean,
  ) => Promise<boolean>;
  previewUrl?: string;
  duration?: number;
  onVideoError: () => void;
  onVideoReady: () => void;
};
export function GiftRecipientEditor({
  editing, initialCatalog = false, placement = true,
  format,
  widthMm,
  artwork,
  viewport,
  onViewport,
  permission,
  actions,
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
  const [tool, setTool] = useState(placement ? "Фото" : "Видео");
  const browseVideo = useRef<HTMLVideoElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [dragDistance, setDragDistance] = useState(0);
  const didSwipe = useRef(false);
  const swipeStart = useRef<{x:number; y:number} | null>(null);
  const [catalog, setCatalog] = useState(initialCatalog);
  const [turned, setTurned] = useState(false);

  type Edit = { sources?: Sources; viewport: GiftViewport; speed: number; turned: boolean; clip: GiftClip };
  const [past, setPast] = useState<Edit[]>([]);
  const [future, setFuture] = useState<Edit[]>([]);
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
  function snapshot(): Edit {
    return { sources: chosen, viewport, speed, turned, clip };
  }
  function remember() {
    setPast([...past.slice(-39), snapshot()]);
    setFuture([]);
  }
  function changeFrame(value: GiftViewport) {
    if (chosen && editing) remember();
    onViewport(value);
  }
  async function restore(back: boolean) {
    const from = back ? past : future;
    const target = from.at(-1);
    if (!target || disabled) return;
    if (
      target.sources &&
      (target.sources !== chosen || target.speed !== speed || target.turned !== turned) &&
      !(await prepare(target.sources.picture, target.sources.sound, target.speed, target.turned))
    )
      return;
    setPast(back ? past.slice(0,-1) : [...past, snapshot()]);
    setFuture(back ? [...future, snapshot()] : future.slice(0,-1));
    setChosen(target.sources);
    setClip(target.clip);
    onViewport(target.viewport);
    setTurned(target.turned);
    setSpeed(target.speed);
    setEditing(Boolean(target.sources));
    setPlayhead(0);
  }
  async function apply(picture: File | GiftClip, sound: GiftSound | "original", rate = speed, rotate = turned) {
    if (disabled) return;
    const normal =
      sound !== "original" &&
      (("clip" in sound && !(picture instanceof File) && picture.id === sound.clip.id) ||
        ("file" in sound && sound.file === picture))
        ? "original"
        : sound;
    if (await prepare(picture, normal, rate, rotate)) {
      if (chosen) remember();
      setTurned(rotate);
      setCatalog(false);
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
            format={format}
            widthMm={widthMm}
            artwork={artwork}
            source={previewUrl}
            viewport={viewport}
            turned={placement && turned}
            onTurn={
              disabled
                ? undefined
                : (next) => {
                    if (chosen && editing) void apply(chosen.picture, chosen.sound, speed, next);
                    else setTurned(next);
                  }
            }
            onViewport={disabled || !placement ? undefined : changeFrame}
            videoRef={video}
            onTime={setPlayhead}
            onReady={onVideoReady}
            onError={onVideoError}
          />
          <div className="gift-history">
            <button
              type="button"
              disabled={disabled || !past.length}
              onClick={() => void restore(true)}
              aria-label="Назад"
              title="Отменить правку"
            >
              <Undo2 size={17} />
              Назад
            </button>
            <button
              type="button"
              disabled={disabled || !future.length}
              onClick={() => void restore(false)}
              aria-label="Вперёд"
              title="Повторить правку"
            >
              <Redo2 size={17} />
              Вперёд
            </button>
          </div>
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
          <div className="gift-editor-tools" data-tool={tool}>
            <div className="gift-tool-rail" role="group" aria-label="Инструменты монтажа">
              {[
                { label: "Фото", icon: PhotoIcon },
                { label: "Звук", icon: Music2 },
                { label: "Видео", icon: Film },
                { label: "Скорость", icon: Gauge },
              ].filter(entry => placement || entry.label !== "Фото").map(({ label, icon: Icon }) => (
                <button key={label} type="button" aria-pressed={tool === label} onClick={() => setTool(label)}>
                  <Icon size={18} />
                  {label}
                </button>
              ))}
            </div>
            <fieldset key={tool} className="gift-tool-panel" disabled={disabled} aria-label={tool}>
              {tool === "Фото" && (
                <>
                  {(["width", "height"] as const).map((axis) => (
                    <label key={axis}>
                      {axis === "width" ? "Ширина видео" : "Высота видео"}
                      <input
                        type="range"
                        min=".08"
                        max={Math.max(4, viewport[axis])}
                        step=".01"
                        value={viewport[axis]}
                        onChange={(e) => {
                          const value = Number(e.target.value);
                          changeFrame({
                            ...viewport,
                            [axis]: value,
                            [axis === "width" ? "x" : "y"]: Math.max(.04 - value, viewport[axis === "width" ? "x" : "y"]),
                          });
                        }}
                      />
                    </label>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      changeFrame({ ...viewport, x: (1 - viewport.width) / 2, y: (1 - viewport.height) / 2 })
                    }
                  >
                    По центру
                  </button>
                  <button type="button" onClick={() => changeFrame(defaultGiftViewport)}>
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
                      setCatalog(true);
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
                      setCatalog(true);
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
          </div>
          {permission}
          {actions && <div className="gift-action-strip">{actions}</div>}
        </>
      ) : (
        <>
          <div className="gift-catalog-trigger">
            <button type="button" aria-expanded={catalog} onClick={() => { setCollapsed(false); setCatalog(!catalog); }}>
              <FolderOpen size={18} />
              Каталог
            </button>
          </div>
          {catalog && <GiftClipPicker clip={clip} select={item => {
            flushSync(() => {
              setClip(item);
              setCollapsed(false);
            });
            if (item.kind === "video" && browseVideo.current) {
              browseVideo.current.currentTime = 0;
              void browseVideo.current.play().catch(() => { /* Manual playback remains available. */ });
            }
          }} />}
          <div className="gift-browse-preview" data-browsing={catalog} data-collapsed={collapsed}
            style={dragDistance ? {transform:`translateY(${dragDistance}px)`} : undefined}>
          <button type="button" className="gift-drawer-handle" aria-expanded={!collapsed}
            aria-label={collapsed ? "Развернуть предпросмотр" : "Свернуть панель предпросмотра"}
            onClick={event => { if (!didSwipe.current || event.detail === 0) setCollapsed(value => !value); didSwipe.current = false; }}
            onPointerDown={event => {
              if (!event.isPrimary || event.button !== 0) return;
              didSwipe.current = false;
              event.currentTarget.setPointerCapture(event.pointerId);
              swipeStart.current = {x:event.clientX,y:event.clientY};
            }}
            onPointerMove={event => {
              if (!swipeStart.current || !event.isPrimary) return;
              const delta = event.clientY - swipeStart.current.y;
              setDragDistance(collapsed ? Math.max(-48,Math.min(0,delta)) : Math.max(0,delta));
            }}
            onPointerUp={event => {
              if (!swipeStart.current || !event.isPrimary) return;
              const delta = event.clientY - swipeStart.current.y;
              if (Math.abs(delta) >= 20 && Math.abs(delta) > Math.abs(event.clientX - swipeStart.current.x)) {
                didSwipe.current = true;
                setCollapsed(delta > 0);
              }
            }}
            onLostPointerCapture={event => {if (event.target === event.currentTarget) { swipeStart.current=null; setDragDistance(0); }}}><i aria-hidden="true" />{collapsed && "Предпросмотр"}</button>
          {clip.kind === "video" && (
            <GiftFrame
              key={clip.id}
              videoRef={browseVideo}
              interactivePreview={catalog}
              rotateSource={placement && turned}
              format={format}
              widthMm={widthMm}
              artwork={artwork}
              source={catalogMediaUrl(clip, "mp4")}
              viewport={viewport}
              turned={placement && turned}
              onTurn={placement ? setTurned : undefined}
              onViewport={disabled || !placement ? undefined : changeFrame}
            />
          )}
          {clip.kind === "audio" && <audio controls src={catalogMediaUrl(clip, "m4a")} aria-label={clip.title} />}
          <div className="gift-action-strip">
            <button
              type="button"
              disabled={disabled}
              aria-label="Видео с устройства"
              onClick={() => openFile(chosen ? keepTrack() : "original")}
            >
              <Upload size={18} />
              Файл
            </button>
            <button
              type="button"
              disabled={disabled}
              aria-label="Продолжить в редакторе"
              onClick={() => {
                if (chosen && tool === "Звук") void apply(chosen.picture, catalogSound);
                else if (clip.kind === "video") void apply(clip, chosen ? keepTrack() : "original");
                else if (chosen) void apply(chosen.picture, catalogSound);
                else openFile(catalogSound);
              }}
            >
              <Pencil size={18} />
              Монтаж
            </button>
            {chosen && (
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  setClip(priorClip.current);
                  setCatalog(false);
                  setEditing(true);
                }}
              >
                Вернуться в редактор
              </button>
            )}
            {actions}
          </div>
          {permission}
          </div>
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
          if (await prepare(chosen.picture, track, speed, turned)) {
            remember();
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
