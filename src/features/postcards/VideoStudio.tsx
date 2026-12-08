import { useLayoutEffect, useRef, useState } from "react";
import PartnerGiftVideo, { type PreparedGiftVideo } from "./PartnerGiftVideo";
import { defaultGiftViewport } from "./buyer/postcardBuyerApi";
import { videoAccept } from "../media/mediaValidation";
import "./VideoStudio.css";

export default function VideoStudio({
  artwork = "",
  onClose,
  onUse,
}: {
  artwork?: string;
  onClose: () => void;
  onUse: (file: File) => void;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const [video, setVideo] = useState<PreparedGiftVideo>();
  const [viewport, setViewport] = useState(defaultGiftViewport);
  const [error, setError] = useState("");
  const exportTask = useRef<AbortController | null>(null);
  const [working, setWorking] = useState(false);
  useLayoutEffect(() => {
    const dialog = panel.current!;
    dialog.showModal();
    return () => {
      dialog.close();
      exportTask.current?.abort();
    };
  }, []);
  async function apply() {
    if (!video || working || exportTask.current) return;
    if (!artwork) {
      onUse(video.file);
      return;
    }
    const task = new AbortController();
    exportTask.current = task;
    setWorking(true);
    setError("");
    try {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.src = artwork;
      await image.decode();
      task.signal.throwIfAborted();
      const whole = viewport.x === 0 && viewport.y === 0 && viewport.width === 1 && viewport.height === 1;
      const aspect = video.metadata.width / video.metadata.height;
      if (whole && Math.abs((aspect * image.naturalHeight) / image.naturalWidth - 1) < 0.005) {
        onUse(video.file);
        return;
      }
      const { mixGiftVideo } = await import("./buyer/mixGiftVideo");
      const file = await mixGiftVideo(video.file, undefined, undefined, 1, task.signal, true, 1, false, {
        image,
        viewport,
      });
      if (!task.signal.aborted) onUse(file);
    } catch {
      if (!task.signal.aborted) setError("Не удалось собрать видео. Можно повторить или выбрать исходный файл.");
    } finally {
      exportTask.current = null;
      if (!task.signal.aborted) setWorking(false);
    }
  }
  return (
    <dialog ref={panel} className="ar-video-studio gift-recipient" aria-label="Редактор видео" onCancel={onClose}>
      <header>
        <h2>Редактор видео</h2>
        <button type="button" onClick={onClose}>
          Назад к фото
        </button>
      </header>
      <PartnerGiftVideo
        initialCatalog
        placement={Boolean(artwork)}
        consent
        disabled={working}
        artwork={artwork}
        viewport={viewport}
        onViewport={setViewport}
        permission={null}
        limits={{ maxVideoBytes: 15 * 1024 * 1024, maxVideoSeconds: 120 }}
        onPrepared={setVideo}
        onPreparing={setWorking}
        actions={
          <button type="button" disabled={!video || working} onClick={() => void apply()}>
            {working ? "Подготовка…" : "Применить видео"}
          </button>
        }
      />
      {error && <p role="alert">{error}</p>}
      <label className="ar-video-original">
        Выбрать файл без монтажа
        <input
          type="file"
          accept={videoAccept}
          disabled={working}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onUse(file);
          }}
        />
      </label>
    </dialog>
  );
}
