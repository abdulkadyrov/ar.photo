import "./ArVideoLibrary.css";
import { useState, useRef, useEffect } from "react";
import { useGiftLibrary } from "../postcards/buyer/useGiftLibrary";
import { catalogMediaUrl, loadGiftMedia, type GiftClip } from "../postcards/buyer/giftMedia";
import GiftVideoCard from "../../shared/ui/GiftVideoCard";

export default function ArVideoLibrary({ onUpload, disabled }: { onUpload: (file: File) => void; disabled: boolean }) {
  const { items, failed, retry } = useGiftLibrary();
  const controller = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => controller.current?.abort(), []);
  async function choose(clip: GiftClip) {
    if (disabled || controller.current) return;
    const task = new AbortController();
    controller.current = task;
    setLoading(true);
    setError("");
    try {
      const file = await loadGiftMedia(clip, "mp4", task.signal);
      if (!task.signal.aborted) onUpload(file);
    } catch {
      if (!task.signal.aborted) setError("Не удалось открыть ролик. Попробуйте ещё раз.");
    } finally {
      controller.current = null;
      if (!task.signal.aborted) setLoading(false);
    }
  }
  return (
    <section aria-label="Каталог видео" className="ar-video-library">
      <h3 className="font-semibold">Каталог видео</h3>
      <fieldset disabled={disabled || loading} className="ar-video-library-grid">
        {items
          .filter((item) => item.kind === "video")
          .map((item) => (
            <div key={item.id} className="min-w-0">
              <GiftVideoCard
                selectionOnly
                active={false}
                title={item.title}
                source={catalogMediaUrl(item, "mp4")}
                playLabel={"Выбрать ролик " + item.title}
                onActivate={() => void choose(item)}
              />
              <button type="button" className="gift-ar-clip-name" onClick={() => void choose(item)}>
                {item.title}
              </button>
            </div>
          ))}
      </fieldset>
      {loading && <p role="status">Открываем ролик…</p>}
      {error && <p role="alert">{error}</p>}
      {failed && (
        <button type="button" onClick={() => void retry()}>
          Повторить загрузку каталога
        </button>
      )}
    </section>
  );
}
