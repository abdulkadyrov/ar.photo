import { useEffect, useRef, useState } from "react";
import { Maximize2, Play, X } from "lucide-react";
import "./GiftVideoCard.css";

type Props = { source: string | File; title: string; active: boolean; onActivate: () => void; selectionOnly?: boolean; playLabel?: string };

export default function GiftVideoCard({ source, title, active, onActivate, playLabel, selectionOnly }: Props) {
  const card = useRef<HTMLDivElement>(null);
  const inlineVideo = useRef<HTMLVideoElement>(null);
  const expandedVideo = useRef<HTMLVideoElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const started = useRef(false);
  const fullStart = useRef(0);
  const [nearViewport, setVisible] = useState(false);
  const mediaUrl = useRef("");
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(false);
  const [audioOnly, setAudioOnly] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!card.current || !window.IntersectionObserver) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!nearViewport) return;
    started.current = false;
    const next = typeof source === "string" ? source : URL.createObjectURL(source);
    mediaUrl.current = next;
    if (inlineVideo.current) inlineVideo.current.src = next;
    return () => {
      mediaUrl.current = "";
      if (typeof source !== "string") URL.revokeObjectURL(next);
    };
  }, [nearViewport, source]);
  useEffect(() => {
    if (!active) {
      inlineVideo.current?.pause();
      dialog.current?.close();
    }
  }, [active]);

  function play(video: HTMLVideoElement) {
    video.muted = false;
    void video.play().catch((reason: Error) => {
      if (reason.name !== "AbortError") setError(true);
    });
  }
  function playInline() {
    if (!inlineVideo.current || !mediaUrl.current) return;
    onActivate();
    if (!started.current) inlineVideo.current.currentTime = 0;
    started.current = true;
    setError(false);
    play(inlineVideo.current);
  }
  function openFull() {
    if (!mediaUrl.current || !dialog.current || !expandedVideo.current) return;
    if (!selectionOnly) onActivate();
    fullStart.current = started.current ? (inlineVideo.current?.currentTime ?? 0) : 0;
    started.current = true;
    inlineVideo.current?.pause();
    setExpanded(true);
    setError(false);
    dialog.current.showModal();
    expandedVideo.current.src = mediaUrl.current;
    play(expandedVideo.current);
  }
  function closeFull() {
    const video = expandedVideo.current;
    if (video) {
      video.pause();
      if (inlineVideo.current?.readyState && video.readyState) inlineVideo.current.currentTime = video.currentTime;
      video.removeAttribute("src");
      video.load();
    }
    setExpanded(false);
  }
  return (
    <div className="gift-video-card" ref={card}>
      {nearViewport && <video
        ref={inlineVideo}
        preload="metadata"
        muted={!active}
        playsInline
        aria-label={title}
        controls={active && playing}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          setAudioOnly(video.videoWidth === 0);
          if (!started.current && Number.isFinite(video.duration))
            video.currentTime = Math.min(1.5, video.duration / 2);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={() => setError(true)}
      />}
      {!playing && (
        <button
          className={selectionOnly ? "gift-video-select" : "gift-video-start"}
          type="button"
          disabled={!nearViewport}
          aria-label={playLabel ?? "Воспроизвести " + title}
          onClick={selectionOnly ? onActivate : playInline}
        >
          {!selectionOnly && <Play size={20} fill="currentColor" />}
        </button>
      )}
      <button
        className="gift-video-expand"
        type="button"
        disabled={!nearViewport}
        aria-label={"Открыть полностью " + title}
        onClick={openFull}
      >
        <Maximize2 size={17} />
      </button>
      {audioOnly && !error && <span className="gift-video-error">Браузер поддерживает только звук</span>}
      {error && !expanded && (
        <span className="gift-video-error" role="status">
          Не удалось воспроизвести
        </span>
      )}
      <dialog className="gift-video-dialog" ref={dialog} aria-label={title} onClose={closeFull}>
        <video
          ref={expandedVideo}
          aria-label={title}
          controls
          playsInline
          preload="none"
          onLoadedMetadata={(event) => {
            if (fullStart.current > 0) event.currentTarget.currentTime = fullStart.current;
          }}
          onError={() => {
            if (expandedVideo.current?.hasAttribute("src")) setError(true);
          }}
        />
        <button type="button" aria-label="Закрыть полный экран" onClick={() => dialog.current?.close()}>
          <X />
        </button>
        {error && expanded && (
          <span className="gift-video-error" role="status">
            Не удалось воспроизвести
          </span>
        )}
      </dialog>
    </div>
  );
}
