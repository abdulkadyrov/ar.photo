import { useEffect, useRef, useState, type CSSProperties } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Pause, Play, RotateCcw, Volume2, VolumeX, ZoomOut, ZoomIn } from "lucide-react";

type Phase = "ready" | "gift" | "aim" | "scan" | "camera" | "turn" | "video";
const labels: Record<Phase, string> = {
  ready: "Kinder с QR-кодом",
  gift: "Kinder с QR-кодом",
  aim: "Наводим телефон на код",
  turn: "Поворачиваем телефон",
  scan: "Сканирование QR…",
  camera: "Хан Зама · AR-камера",
  video: "Хан Зама · AR-камера",
};
const sequence = {
  gift: ["aim", 550],
  aim: ["scan", 1050],
  scan: ["camera", 900],
  camera: ["turn", 800],
  turn: ["video", 1050],
} as const;
const bound = (value: number, limit: number) => Math.max(-limit, Math.min(value, limit));

export function KinderCameraDemo({
  image,
  video,
  viewerUrl,
  autoStart = false,
}: {
  image: string;
  video: string;
  viewerUrl: string;
  autoStart?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>("ready");
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [awaitingSound, setAwaitingSound] = useState(true);
  const [error, setError] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [zoomStep, setZoomStep] = useState(0);
  const scene = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLVideoElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const movable = phase === "video";
  const transitioning = phase !== "ready" && !movable;
  useEffect(() => {
    if (phase === "ready" || phase === "video") return;
    const [next, delay] = sequence[phase];
    const timer = window.setTimeout(() => setPhase(next), delay);
    return () => clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    if (
      !autoStart ||
      phase !== "ready" ||
      !scene.current ||
      !("IntersectionObserver" in window) ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setPhase("gift");
      },
      { threshold: 0.35 },
    );
    observer.observe(scene.current);
    return () => observer.disconnect();
  }, [autoStart, phase]);

  function chooseSound(silent: boolean) {
    const player = media.current;
    if (!player) return;
    player.muted = silent;
    setMuted(silent);
    setAwaitingSound(false);
    setError(false);
    void player.play().catch(() => setError(true));
  }

  function begin() {
    setAwaitingSound(true);
    setZoomStep(0);
    setError(false);
    setPlaying(false);
    setOffset({ x: 0, y: 0 });
    setPhase("gift");
  }
  function toggle() {
    if (phase === "ready") return begin();
    const player = media.current;
    if (!player) return;
    if (!player.paused) return player.pause();
    if (error) player.load();
    setError(false);
    void player.play().catch(() => setError(true));
  }
  const qr = <QRCodeSVG value={viewerUrl} size={64} marginSize={3} className="kinder-sticker" title="QR-код для просмотра примера в AR" />;
  return (
    <figure className="public-example-figure">
      <div
        ref={scene}
        className="kinder-scene"
        data-phase={phase}
        style={
          {
            "--gift-scale": 1 - zoomStep * 0.2,
            "--drag-x": offset.x + "cqw",
            "--drag-y": offset.y + "cqw",
          } as CSSProperties
        }
      >
        <div className="kinder-box">
          <img src={image} alt="Именная коробка Kinder с мальчиком" />
          {qr}
        </div>
        <div
          className="kinder-phone"
          role="group"
          tabIndex={movable && !awaitingSound ? 0 : -1}
          aria-label="Макет телефона. Перемещайте стрелками или перетаскивайте."
          onKeyDown={(e) => {
            if (!movable) return;
            const delta = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] }[e.key];
            if (!delta) return;
            e.preventDefault();
            setOffset((p) => ({ x: bound(p.x + delta[0], 35), y: bound(p.y + delta[1], 21) }));
          }}
          onPointerDown={(e) => {
            if (!movable || !e.isPrimary || e.button !== 0) return;
            const unit = scene.current!.clientWidth / 100;
            drag.current = { id: e.pointerId, x: e.clientX - offset.x * unit, y: e.clientY - offset.y * unit };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (drag.current?.id !== e.pointerId) return;
            const unit = scene.current!.clientWidth / 100;
            setOffset({
              x: bound((e.clientX - drag.current.x) / unit, 35),
              y: bound((e.clientY - drag.current.y) / unit, 21),
            });
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
        >
          <div className="kinder-camera-splash" aria-hidden="true">
            <img src={import.meta.env.BASE_URL + "icon.svg"} alt="" />
            <strong>Хан Зама</strong>
            <span>AR-камера</span>
          </div>
        </div>
        <div className="kinder-window" aria-hidden="true">
          <div className="kinder-box">
            <img src={image} alt="" />
            {qr}
            {phase === "video" && (
              <video
                src={video}
                ref={media}
                muted={muted}
                preload="auto"
                playsInline
                loop
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onError={() => setError(true)}
              />
            )}
          </div>
        </div>
        <span className="kinder-camera-label" role="status">
          {labels[phase]}
        </span>
        {phase === "video" && awaitingSound && (
          <div className="kinder-sound-prompt" role="group" aria-label="Выбор звука">
            <strong>Включить звук?</strong>
            <span>Ролик на паузе</span>
            <button type="button" onClick={() => chooseSound(false)}>
              <Volume2 size={18} /> Включить звук
            </button>
            <button type="button" onClick={() => chooseSound(true)}>
              Смотреть без звука
            </button>
          </div>
        )}
      </div>
      {!(phase === "video" && awaitingSound) && (
        <div className="kinder-buttons">
          <button
            type="button"
            className="public-action public-action-primary kinder-play"
            onClick={toggle}
            disabled={transitioning}
          >
            {playing ? <Pause size={18} /> : <Play size={18} />}
            {transitioning ? labels[phase] : playing ? "Пауза" : "Смотреть видео"}
          </button>
          {phase === "video" && (
            <>
              <button
                type="button"
                aria-label="Отдалить камеру"
                disabled={zoomStep === 3}
                onClick={() => setZoomStep((n) => Math.min(3, n + 1))}
              >
                <ZoomOut />
              </button>
              <button
                type="button"
                aria-label="Приблизить камеру"
                disabled={zoomStep === 0}
                onClick={() => setZoomStep((n) => Math.max(0, n - 1))}
              >
                <ZoomIn />
              </button>
              <button
                type="button"
                aria-label={muted ? "Включить звук" : "Выключить звук"}
                onClick={() => setMuted(!muted)}
              >
                {muted ? <VolumeX /> : <Volume2 />}
              </button>
              <button type="button" aria-label="Повторить сканирование" onClick={begin}>
                <RotateCcw />
              </button>
            </>
          )}
        </div>
      )}
      {error && <p role="alert">Видео не загрузилось. Нажмите «Смотреть видео», чтобы повторить.</p>}
      <figcaption>«Тачки» · ролик из каталога подарков</figcaption>
    </figure>
  );
}
