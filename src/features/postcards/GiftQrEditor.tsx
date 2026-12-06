import { useRef, useState, type PointerEvent } from "react";
import { QrCode } from "lucide-react";
import { giftDimensions, qrRect, clampUnit, type QrPlacement, type GiftDimensions } from "./giftArtwork";

export function GiftQrEditor({
  url,
  qr,
  onChange,
  onLoad,
  onError,
}: {
  url: string;
  qr: QrPlacement;
  onChange: (value: QrPlacement) => void;
  onLoad: () => void;
  onError: (message: string) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; dx: number; dy: number } | null>(null);
  const [dimensions, setDimensions] = useState<GiftDimensions>({ width: 1200, height: 1800 });
  const { width, height } = dimensions;
  const box = qrRect(dimensions, qr);
  const update = (value: QrPlacement) =>
    onChange({ x: clampUnit(value.x), y: clampUnit(value.y), size: clampUnit(value.size) });
  function point(event: PointerEvent<HTMLButtonElement>) {
    const rect = stage.current!.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * width) / rect.width,
      y: ((event.clientY - rect.top) * height) / rect.height,
    };
  }
  return (
    <section className="gift-qr-editor">
      <h3>Положение QR-кода</h3>
      <div
        ref={stage}
        className="gift-qr-stage"
        style={{
          position: "relative",
          aspectRatio: width + "/" + height,
          maxWidth: "min(100%, " + (width / height) * 65 + "vh)",
          background: "white",
        }}
      >
        <img
          className="gift-result-image"
          src={url}
          alt="Загруженное оформление наклейки"
          onLoad={(event) => {
            try {
              setDimensions(giftDimensions(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight));
              onLoad();
            } catch (err) {
              onError((err as Error).message);
            }
          }}
          onError={() => onError("Не удалось прочитать изображение. Выберите другой файл.")}
          draggable={false}
          style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
        />
        <button
          type="button"
          className="gift-qr-drag"
          aria-label="Переместить QR-код"
          aria-describedby="gift-qr-hint"
          style={{
            position: "absolute",
            left: (box.x / width) * 100 + "%",
            top: (box.y / height) * 100 + "%",
            width: (box.size / width) * 100 + "%",
            aspectRatio: "1",
            touchAction: "none",
            padding: 0,
            minHeight: 0,
          }}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            const p = point(event);
            drag.current = { id: event.pointerId, dx: p.x - box.x, dy: p.y - box.y };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (drag.current?.id !== event.pointerId) return;
            const p = point(event);
            update({
              ...qr,
              x: (p.x - drag.current.dx) / (width - box.size),
              y: (p.y - drag.current.dy) / (height - box.size),
            });
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onKeyDown={(event) => {
            const move = event.shiftKey ? 0.05 : 0.01;
            const changes: Record<string, Partial<QrPlacement>> = {
              ArrowLeft: { x: qr.x - move },
              ArrowRight: { x: qr.x + move },
              ArrowUp: { y: qr.y - move },
              ArrowDown: { y: qr.y + move },
            };
            if (changes[event.key]) {
              event.preventDefault();
              update({ ...qr, ...changes[event.key] });
            }
          }}
        >
          <QrCode aria-hidden="true" size="83%" />
        </button>
      </div>
      <p id="gift-qr-hint">Перетащите код пальцем или мышью. С клавиатуры используйте стрелки.</p>
      <label className="gift-qr-controls">
        Размер QR-кода · {Math.round((box.size / Math.min(width, height)) * 100)}%
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={qr.size}
          onChange={(event) => update({ ...qr, size: Number(event.target.value) })}
        />
      </label>
    </section>
  );
}
