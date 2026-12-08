import { useEffect, useRef, useState } from "react";
import { GiftRecipientEditor } from "./buyer/GiftRecipientEditor";
import { collection, recordGiftUse, type GiftClip, type GiftSound } from "./buyer/giftMedia";
import { prepareGiftVideo } from "./buyer/prepareGiftVideo";
import type { GiftViewport, BuyerVideoMetadata } from "./buyer/postcardBuyerApi";
import "./buyer/PostcardBuyerPage.css";

export type PreparedGiftVideo = { file: File; metadata: BuyerVideoMetadata };
export default function PartnerGiftVideo({
  consent, initialCatalog = false, placement = true,
  format, widthMm, artwork,
  viewport,
  onViewport,
  permission, actions,
  disabled,
  limits,
  onPrepared,
  onPreparing,
}: {
  initialCatalog?: boolean;
  placement?: boolean;
  consent: boolean;
  format?: string;
  widthMm?: number;
  artwork: string;
  viewport: GiftViewport;
  onViewport: (value: GiftViewport) => void;
  permission: React.ReactNode;
  actions: React.ReactNode;
  disabled: boolean;
  limits: { maxVideoBytes: number; maxVideoSeconds: number };
  onPrepared: (video: PreparedGiftVideo) => void;
  onPreparing: (value: boolean) => void;
}) {
  const [clip, setClip] = useState<GiftClip>(collection[0]);
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState<{ url: string; duration: number }>();
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [preparing, setPreparing] = useState(false);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  async function prepare(input: File | GiftClip, audio: GiftSound | "original", speed = 1, quarterTurn = false) {
    if (!consent || disabled || operation.current) return false;
    const controller = new AbortController();
    operation.current = controller;
    setPreparing(true);
    onPreparing(true);
    setProgress(null);
    setError("");
    try {
      const result = await prepareGiftVideo(
        input,
        audio === "original" ? undefined : audio,
        limits,
        controller.signal,
        setProgress,
        { speed, quarterTurn },
      );
      if (!(input instanceof File)) recordGiftUse(input);
      else if (audio !== "original" && "clip" in audio) recordGiftUse(audio.clip);
      setPreview({ url: URL.createObjectURL(result.file), duration: result.metadata.durationSeconds });
      onPrepared({ file: result.file, metadata: result.metadata });
      return true;
    } catch (error) {
      if (!controller.signal.aborted)
        setError(error instanceof Error ? error.message : "Не удалось подготовить ролик.");
      return false;
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) {
        setPreparing(false);
        onPreparing(false);
      }
    }
  }
  return (
    <>
      <GiftRecipientEditor initialCatalog={initialCatalog} placement={placement}
        format={format} widthMm={widthMm} artwork={artwork}
        viewport={viewport}
        onViewport={onViewport}
        permission={permission} actions={actions}
        editing={editing}
        setEditing={setEditing}
        clip={clip}
        setClip={setClip}
        disabled={disabled || !consent || preparing}
        prepare={prepare}
        previewUrl={preview?.url}
        duration={preview?.duration}
        onVideoReady={() => {}}
        onVideoError={() => setError("Не удалось воспроизвести предпросмотр.")}
      />
      {preparing && (
        <p role="status">
          {progress === null ? "Готовим видео…" : "Сжимаем видео: " + Math.round(progress * 100) + "%"}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
