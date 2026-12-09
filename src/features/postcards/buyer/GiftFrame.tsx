import { useEffect, useRef, useState, type PointerEvent, type TouchEvent, type RefObject } from "react";
import {
  RotateCwSquare,
  Pencil,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  Pause,
  Play,
} from "lucide-react";
import type { GiftViewport } from "./postcardBuyerApi";
import "./giftFrame.css";
import { GiftModelPreview } from "./GiftModelPreview";

const clamp = (value: number, max: number) => Math.round(Math.max(0, Math.min(value, max)) * 1000) / 1000;

// Keep a small handle inside the photograph so an offset layer can always be picked up again.
const position = (value: number, size: number) => Math.round(Math.max(0.04 - size, Math.min(0.96, value)) * 1000) / 1000;

type Props = {
  interactivePreview?: boolean;
  rotateSource?: boolean;
  turned?: boolean;
  onTurn?: (turned: boolean) => void;
  format?: string;
  widthMm?: number;
  artwork?: string | null;
  source: string;
  viewport: GiftViewport;
  onViewport?: (value: GiftViewport) => void;
  videoRef?: RefObject<HTMLVideoElement | null>;
  onTime?: (value: number) => void;
  onReady?: () => void;
  onError?: () => void;
};

export function GiftFrame({
  interactivePreview = false,
  rotateSource = false,
  turned = false,
  onTurn,
  format,
  widthMm,
  artwork,
  source,
  viewport,
  onViewport,
  videoRef,
  onTime,
  onReady,
  onError,
}: Props) {
  const [adjusting, setAdjusting] = useState(false);
  const [landscape, setLandscape] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const pointers = useRef(new Map<number, {x:number; y:number}>());
  const pannable = (expanded || interactivePreview) && !adjusting;
  const dialog = useRef<HTMLDialogElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (expanded) dialog.current?.showModal();
  }, [expanded]);
  const box = useRef<HTMLDivElement>(null);
  const localVideo = useRef<HTMLVideoElement>(null);
  const video = videoRef ?? localVideo;
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const gesture = useRef<{ id: number; x: number; y: number; start: GiftViewport; resize: boolean } | null>(null);
  type Contact = { x: number; y: number; distance: number };
  const touchEdit = useRef<{ origin: Contact; frame: GiftViewport; latest: GiftViewport } | null>(null);
  function contact(e: TouchEvent<HTMLDivElement>): Contact {
    const rect = e.currentTarget.getBoundingClientRect();
    const first = e.touches[0], second = e.touches[1] ?? first;
    const x = ((first.clientX + second.clientX) / 2 - rect.left) / rect.width;
    const y = ((first.clientY + second.clientY) / 2 - rect.top) / rect.height;
    return {
      x: turned ? y : x, y: turned ? 1 - x : y,
      distance: Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY),
    };
  }
  function rebaseTouch(e: TouchEvent<HTMLDivElement>) {
    if (!adjusting || !onViewport || !e.touches.length) {
      touchEdit.current = null;
      return;
    }
    const frame = touchEdit.current?.latest ?? viewport;
    touchEdit.current = { origin: contact(e), frame, latest: frame };
  }
  function moveTouch(e: TouchEvent<HTMLDivElement>) {
    const edit = touchEdit.current;
    if (!edit || !onViewport || !adjusting || !e.touches.length) return;
    const next = contact(e);
    const { frame, origin } = edit;
    const scale = origin.distance < 1 ? 1 : Math.min(
      Math.max(1, 4 / Math.max(frame.width, frame.height)),
      Math.max(.08 / Math.min(frame.width, frame.height), next.distance / origin.distance),
    );
    const width = frame.width * scale, height = frame.height * scale;
    edit.latest = {
      width, height,
      x: position(next.x - (origin.x - frame.x) * scale, width),
      y: position(next.y - (origin.y - frame.y) * scale, height),
    };
    onViewport(edit.latest);
  }
  function start(e: PointerEvent<HTMLButtonElement>, resize: boolean) {
    if (!onViewport || (adjusting && e.pointerType === "touch")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: viewport, resize };
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    const rect = box.current?.getBoundingClientRect();
    if (!rect || !g || g.id !== e.pointerId || !onViewport) return;
    const dx = turned ? (e.clientY - g.y) / rect.height : (e.clientX - g.x) / rect.width;
    const dy = turned ? (g.x - e.clientX) / rect.width : (e.clientY - g.y) / rect.height;
    const v = g.start;
    if (g.resize) {
      const width = clamp(Math.max(0.08, v.width + dx), 4);
      const height = clamp(Math.max(0.08, v.height + dy), 4);
      onViewport({ x: position(v.x, width), y: position(v.y, height), width, height });
    } else {
      onViewport({ ...v, x: position(v.x + dx, v.width), y: position(v.y + dy, v.height) });
    }
  }
  const content = (
    <div className="gift-frame-preview">
      <div className="gift-frame-window" data-turned={turned}
        data-pannable={pannable}
        onPointerDown={(event) => {
          if (!pannable || event.button !== 0 || pointers.current.size >= 2) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, {x:event.clientX, y:event.clientY});
        }}
        onLostPointerCapture={event => { pointers.current.delete(event.pointerId); }}
        onPointerMove={(event) => {
          const previous = pointers.current.get(event.pointerId);
          if (!previous) return;
          const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
          const next = {x:event.clientX, y:event.clientY};
          pointers.current.set(event.pointerId, next);
          const rect = event.currentTarget.getBoundingClientRect();
          let dx = next.x - previous.x, dy = next.y - previous.y;
          if (other) {
            const distance = Math.hypot(previous.x-other.x, previous.y-other.y);
            if (distance < 1) return;
            const scale = Math.min(2.5, Math.max(.64, zoom * Math.hypot(next.x-other.x,next.y-other.y) / distance));
            const factor = 1 - scale / zoom;
            dx = dx/2 + factor*((previous.x+other.x)/2-rect.left-rect.width/2-offset.x);
            dy = dy/2 + factor*((previous.y+other.y)/2-rect.top-rect.height/2-offset.y);
            setZoom(scale);
          }
          setOffset(current => ({
            x: Math.max(-rect.width/2, Math.min(rect.width/2,current.x+dx)),
            y: Math.max(-rect.height/2, Math.min(rect.height/2,current.y+dy)),
          }));
        }}>
        <div className="gift-frame-scene" style={{ scale: adjusting ? 1 : zoom, translate: pannable ? `${offset.x}px ${offset.y}px` : undefined }}>
          {format && artwork && !adjusting && (
            <GiftModelPreview
              rotateSource={rotateSource}
              artwork={artwork}
              format={format}
              widthMm={widthMm}
              viewport={viewport}
              video={video}
            />
          )}
          <div className="gift-frame-board" data-adjusting={adjusting} data-model={Boolean(format && artwork && !adjusting)} ref={box}
            onTouchStart={rebaseTouch} onTouchEnd={rebaseTouch} onTouchMove={moveTouch}
            onTouchCancel={() => { touchEdit.current = null; }}>
            {artwork && (
              <img
                src={artwork}
                onLoad={(e) => setLandscape(e.currentTarget.naturalWidth > e.currentTarget.naturalHeight)}
                alt="Макет подарка"
                draggable={false}
              />
            )}
            <div
              className="gift-frame-film"
              data-editable={Boolean(onViewport)}
              style={{
                left: viewport.x * 100 + "%",
                top: viewport.y * 100 + "%",
                width: viewport.width * 100 + "%",
                height: viewport.height * 100 + "%",
              }}
            >
              <video
                data-rotate={rotateSource}
                ref={video}
                src={source}
                playsInline
                preload="metadata"
                aria-label="Предпросмотр монтажа"
                onLoadedMetadata={(e) => {
                  if (Number.isFinite(e.currentTarget.duration))
                    e.currentTarget.currentTime = Math.min(0.06, e.currentTarget.duration / 2);
                }}
                onLoadedData={() => {
                  setFailed(false);
                  onReady?.();
                }}
                onError={() => {
                  setFailed(true);
                  onError?.();
                }}
                onTimeUpdate={(e) => onTime?.(e.currentTarget.currentTime)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEmptied={() => setPlaying(false)}
              />
              {onViewport && (
                <>
                  <button
                    type="button"
                    className="gift-frame-move"
                    aria-label="Переместить видео"
                    onPointerDown={(e) => start(e, false)}
                    onPointerMove={move}
                    onLostPointerCapture={() => {
                      gesture.current = null;
                    }}
                    onKeyDown={(e) => {
                      const shift = {
                        ArrowLeft: [-0.01, 0],
                        ArrowRight: [0.01, 0],
                        ArrowUp: [0, -0.01],
                        ArrowDown: [0, 0.01],
                      }[e.key];
                      if (shift) {
                        e.preventDefault();
                        onViewport({
                          ...viewport,
                          x: position(viewport.x + shift[0], viewport.width),
                          y: position(viewport.y + shift[1], viewport.height),
                        });
                      }
                    }}
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label="Потянуть за угол видео"
                    className="gift-frame-resize"
                    onPointerDown={(e) => start(e, true)}
                    onPointerMove={move}
                    onLostPointerCapture={() => {
                      gesture.current = null;
                    }}
                  />
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="gift-frame-controls">
        {(onViewport || !adjusting) && (
          <>
            {[
              { factor: 0.8, Icon: ZoomOut, label: adjusting ? "Уменьшить видео" : "Отдалить предпросмотр" },
              { factor: 1.25, Icon: ZoomIn, label: adjusting ? "Увеличить видео" : "Приблизить предпросмотр" },
            ].map(({ factor, Icon, label }) => (
              <button
                type="button"
                key={label}
                aria-label={label}
                title={label}
                disabled={
                  !adjusting
                    ? factor > 1
                      ? zoom >= 2.5
                      : zoom <= 0.64
                    : factor > 1
                      ? viewport.width >= 4 || viewport.height >= 4
                      : viewport.width <= 0.08 && viewport.height <= 0.08
                }
                onClick={() => {
                  if (!adjusting) {
                    setZoom(Math.min(2.5, Math.max(0.64, zoom * factor)));
                    return;
                  }
                  if (!onViewport) return;
                  const ratio = Math.min(4 / Math.max(viewport.width, viewport.height), Math.max(0.08 / Math.min(viewport.width, viewport.height), factor));
                  const width = viewport.width * ratio;
                  const height = viewport.height * ratio;
                  onViewport({
                    width,
                    height,
                    x: position(viewport.x + (viewport.width - width) / 2, width),
                    y: position(viewport.y + (viewport.height - height) / 2, height),
                  });
                }}
              >
                <Icon size={16} />
              </button>
            ))}
          </>
        )}
        {adjusting && onViewport && artwork && (
          <button type="button" onClick={() => {
            const photo = box.current?.querySelector("img");
            const player = video.current;
            if (!photo?.naturalWidth || !player?.videoWidth) return;
            const aspect = rotateSource ? player.videoHeight / player.videoWidth : player.videoWidth / player.videoHeight;
            const relative = aspect / (photo.naturalWidth / photo.naturalHeight);
            const width = Math.max(1, relative);
            const height = Math.max(1, 1 / relative);
            onViewport({ width, height, x: (1 - width) / 2, y: (1 - height) / 2 });
          }}>Заполнить фото</button>
        )}
        {onTurn && (
          <button
            type="button"
            aria-label={landscape !== turned ? "Повернуть вертикально" : "Повернуть горизонтально"}
            className="gift-frame-orientation"
            aria-pressed={turned}
            title={landscape !== turned ? "Повернуть вертикально" : "Повернуть горизонтально"}
            onClick={() => { setOffset({ x: 0, y: 0 }); onTurn(!turned); }}
          >
            <RotateCwSquare size={20} />
          </button>
        )}
        {format && artwork && onViewport && (
          <button className="gift-frame-play" type="button" onClick={() => setAdjusting(!adjusting)}>
            <Pencil size={15} />
            {adjusting ? "Готово" : "Редактировать"}
          </button>
        )}
        <button
          aria-label={playing ? "Пауза" : "Посмотреть результат"}
          className="gift-frame-play gift-playback-toggle"
          type="button"
          onClick={() => {
            if (playing) video.current?.pause();
            else void video.current?.play().catch(() => setFailed(true));
          }}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button
          type="button"
          className="gift-frame-enlarge"
          ref={expandButton}
          aria-label={expanded ? "Свернуть предпросмотр" : "Развернуть предпросмотр"}
          onClick={() => {
            video.current?.pause();
            setPlaying(false);
            if (expanded) dialog.current?.close();
            else setExpanded(true);
          }}
        >
          {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
        </button>
      </div>
      {failed && <small role="status">Не удалось воспроизвести видео.</small>}
    </div>
  );
  return expanded ? (
    <dialog
      className="gift-frame-dialog"
      aria-label="Предпросмотр подарка"
      ref={dialog}
      onClose={() => {
        pointers.current.clear();
        setOffset({ x: 0, y: 0 });
        setExpanded(false);
        setPlaying(false);
        requestAnimationFrame(() => expandButton.current?.focus());
      }}
    >
      {content}
    </dialog>
  ) : (
    content
  );
}
