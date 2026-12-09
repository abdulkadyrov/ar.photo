import { useEffect, useRef, useState } from "react";
import { createPostcardPdf } from "./postcardPrint";
import "./GiftSheetPrint.css";

const unit = (n: number) => Math.max(0, Math.min(1, n));

export function GiftSheetPrint({
  blob,
  image,
  token,
  initialWidth,
  dimensions,
}: {
  blob: Blob;
  image: string;
  token: string;
  initialWidth: number;
  dimensions: { width: number; height: number };
}) {
  const [open, setOpen] = useState(false);
  const [landscape, setLandscape] = useState(false);
  const [customWidth, setWidth] = useState<string>();
  const [at, setAt] = useState({ x: 0.5, y: 0.5 });
  const [result, setResult] = useState<{ key: string; url?: string; error?: string }>();
  const sheet = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [pw, ph] = landscape ? [297, 210] : [210, 297];
  const width = Number(customWidth ?? initialWidth);
  const height = (width * dimensions.height) / dimensions.width;
  const fits = width >= 10 && width <= pw && height <= ph;
  const left = (pw - width) * at.x,
    top = (ph - height) * at.y;
  const key = JSON.stringify([token, width, landscape, left, top]);
  useEffect(() => {
    if (!open || !fits) return;
    const controller = new AbortController();
    let url = "";
    const timer = setTimeout(async () => {
      try {
        const pdf = await createPostcardPdf("milka-gift", [{ blob, publicToken: token }], "photo", {
          giftArtwork: true,
          stickerWidthMm: width,
          giftSheet: { landscape, left, top },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(pdf);
        setResult({ key, url });
      } catch {
        if (!controller.signal.aborted) setResult({ key, error: "Не удалось подготовить PDF." });
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [blob, token, open, fits, key, width, landscape, left, top]);
  return (
    <section className="gift-sheet-print">
      <button
        className="btn btn-ghost"
        type="button"
        aria-expanded={open}
        onClick={() => {
          setResult(undefined);
          setOpen(!open);
        }}
      >
        Разместить на А4
      </button>
      {open && (
        <>
          <label>
            Ориентация листа{" "}
            <select
              value={landscape ? "horizontal" : "vertical"}
              onChange={(e) => setLandscape(e.target.value === "horizontal")}
            >
              <option value="vertical">Вертикально</option>
              <option value="horizontal">Горизонтально</option>
            </select>
          </label>
          <label>
            Ширина на А4, мм{" "}
            <input
              type="number"
              min="10"
              max={Math.min(pw, (ph * dimensions.width) / dimensions.height)}
              step="any"
              value={customWidth ?? initialWidth}
              onChange={(e) => setWidth(e.target.value)}
            />
          </label>
          {fits ? (
            <>
              <p>
                {width} × {Number(height.toFixed(1))} мм · Передвиньте наклейку по листу.
              </p>
              <div className="gift-sheet-paper" ref={sheet} style={{ aspectRatio: pw + "/" + ph }}>
                <button
                  className="gift-sheet-sticker"
                  type="button"
                  aria-label="Переместить наклейку по листу А4"
                  style={{
                    left: (left / pw) * 100 + "%",
                    top: (top / ph) * 100 + "%",
                    width: (width / pw) * 100 + "%",
                    height: (height / ph) * 100 + "%",
                  }}
                  onPointerDown={(e) => {
                    if (!e.isPrimary || e.button !== 0) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    drag.current = { id: e.pointerId, x: e.clientX - rect.left, y: e.clientY - rect.top };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    const d = drag.current,
                      r = sheet.current?.getBoundingClientRect();
                    if (!d || d.id !== e.pointerId || !r) return;
                    setAt({
                      x: unit((((e.clientX - r.left - d.x) / r.width) * pw) / Math.max(0.00001, pw - width)),
                      y: unit((((e.clientY - r.top - d.y) / r.height) * ph) / Math.max(0.00001, ph - height)),
                    });
                  }}
                  onLostPointerCapture={() => {
                    drag.current = null;
                  }}
                  onKeyDown={(e) => {
                    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
                    if (!step) return;
                    e.preventDefault();
                    setAt({
                      x: unit(at.x + step[0] / Math.max(1, pw - width)),
                      y: unit(at.y + step[1] / Math.max(1, ph - height)),
                    });
                  }}
                >
                  <img src={image} alt="" draggable={false} />
                </button>
              </div>
              {result?.key === key && result.url ? (
                <a className="btn btn-primary" target="_blank" rel="noreferrer" href={result.url}>
                  Открыть PDF на А4
                </a>
              ) : (
                <p role="status">{(result?.key === key && result.error) || "Подготовка PDF…"}</p>
              )}
              <small>Для точного размера печатайте в масштабе 100%.</small>
            </>
          ) : (
            <p role="status">
              Укажите ширину от 10 до {Math.floor(Math.min(pw, (ph * dimensions.width) / dimensions.height))} мм, чтобы
              наклейка поместилась на лист.
            </p>
          )}
        </>
      )}
    </section>
  );
}
