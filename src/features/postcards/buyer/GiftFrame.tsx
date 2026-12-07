import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { Maximize2, Minimize2, Pause, Play } from "lucide-react";
import type { GiftViewport } from "./postcardBuyerApi";
import "./giftFrame.css";
import { GiftModelPreview } from "./GiftModelPreview";

const clamp = (value: number, max: number) => Math.round(Math.max(0, Math.min(value, max)) * 1000) / 1000;

type Props = {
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

export function GiftFrame({ format, widthMm, artwork, source, viewport, onViewport, videoRef, onTime, onReady, onError }: Props) {
  const [adjusting, setAdjusting] = useState(false);
  const [expanded, setExpanded] = useState(false);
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
  function start(e: PointerEvent<HTMLButtonElement>, resize: boolean) {
    if (!onViewport) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: viewport, resize };
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    const rect = box.current?.getBoundingClientRect();
    if (!rect || !g || g.id !== e.pointerId || !onViewport) return;
    const dx = (e.clientX - g.x) / rect.width;
    const dy = (e.clientY - g.y) / rect.height;
    const v = g.start;
    onViewport(
      g.resize
        ? {
            ...v,
            width: clamp(Math.max(0.08, v.width + dx), 1 - v.x),
            height: clamp(Math.max(0.08, v.height + dy), 1 - v.y),
          }
        : { ...v, x: clamp(v.x + dx, 1 - v.width), y: clamp(v.y + dy, 1 - v.height) },
    );
  }
  const content = (
    <div className="gift-frame-preview">
      {format && artwork && !adjusting && <GiftModelPreview artwork={artwork} format={format} widthMm={widthMm} viewport={viewport} video={video} />}
      <div className="gift-frame-board" data-model={Boolean(format && artwork && !adjusting)} ref={box}>
        {artwork && <img src={artwork} alt="Макет подарка" draggable={false} />}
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
                      x: clamp(viewport.x + shift[0], 1 - viewport.width),
                      y: clamp(viewport.y + shift[1], 1 - viewport.height),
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
      <div className="gift-frame-controls">
        {format && artwork && onViewport && <button className="gift-frame-play" type="button" onClick={() => setAdjusting(!adjusting)}>{adjusting ? "На подарке" : "Размещение"}</button>}
        <button
          className="gift-frame-play"
          type="button"
          onClick={() => {
            if (playing) video.current?.pause();
            else void video.current?.play().catch(() => setFailed(true));
          }}
        >
          {playing ? <Pause size={16} /> : <Play size={16} />} {playing ? "Пауза" : "Посмотреть результат"}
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
