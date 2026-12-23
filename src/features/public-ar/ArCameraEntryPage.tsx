import { devicePostcard } from "../postcards/buyer/devicePostcard";
import { Camera, ScanLine, ShieldCheck } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../shared/ui";
import { PostcardBuyerApi } from "../postcards/buyer/postcardBuyerApi";
import { loadTrackingRuntime } from "./trackingRuntime";
import { classifyViewerError } from "./viewerCapabilities";
import { offerScannedCamera } from "./scannedCamera";
import { startQrCamera, stopMediaStream, waitForPublicProjectQr } from "./qrProjectScanner";
import "./PublicArViewerPage.css";

type CameraEntryMode = "starting" | "scanning" | "resolving" | "error" | "card-error";

export function ArCameraEntryRoute() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<CameraEntryMode>("starting");
  const [message, setMessage] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const startScanning = async () => {
    controllerRef.current?.abort();
    stopMediaStream(streamRef.current);
    const controller = new AbortController();
    controllerRef.current = controller;
    setMessage("");
    setMode("starting");
    let resolving = false;
    try {
      const video = videoRef.current;
      if (!video) throw new DOMException("QR camera unavailable", "NotFoundError");
      void loadTrackingRuntime().catch(() => undefined);
      void import("./PublicArViewerPage").catch(() => undefined);
      const stream = await startQrCamera(video, controller.signal);
      if (controller.signal.aborted) {
        stopMediaStream(stream);
        return;
      }
      streamRef.current = stream;
      setMode("scanning");
      const result = await waitForPublicProjectQr(video, {
        signal: controller.signal,
        onInvalid: () => setMessage("Это не QR-код Хан Зама"),
      });
      controller.signal.throwIfAborted();
      let slug = result.id;
      if (result.kind === "card") {
        resolving = true;
        setMode("resolving");
        setMessage("");
        const snapshot = await new PostcardBuyerApi().lookup(devicePostcard(result.id), null, controller.signal);
        controller.signal.throwIfAborted();
        if (snapshot.card.state !== "published" || !snapshot.card.publicSlug) {
          navigate(`/card/${encodeURIComponent(result.id)}`);
          return;
        }
        slug = snapshot.card.publicSlug;
      }
      offerScannedCamera(slug, stream);
      streamRef.current = null;
      navigate(`/ar/${encodeURIComponent(slug)}`);
    } catch (error) {
      if (controller.signal.aborted) return;
      stopMediaStream(streamRef.current);
      streamRef.current = null;
      if (resolving) {
        setMessage("Не удалось получить данные открытки. Проверьте соединение и повторите сканирование.");
        setMode("card-error");
        return;
      }
      setMessage(classifyViewerError(error).replace(/ Можно открыть обычное видео\.| или откройте обычное видео/g, ""));
      setMode("error");
    }
  };
  const autoStart = useEffectEvent(() => void startScanning());
  useEffect(() => {
    // Defer until after StrictMode's setup/cleanup probe to request permission once.
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) autoStart();
    });
    return () => {
      cancelled = true;
      controllerRef.current?.abort();
      stopMediaStream(streamRef.current);
      streamRef.current = null;
    };
  }, []);

  return (
    <main className="ar-viewer ar-camera-live" data-mode={mode}>
      <video ref={videoRef} className="ar-pairing-camera" autoPlay muted playsInline aria-hidden="true" />
      <header className="ar-camera-brand">
        <strong>Хан Зама</strong>
        <span>Живые фотографии</span>
      </header>
      {mode === "starting" ? (
        <div className="ar-camera-launch" role="status">
          <Camera size={36} aria-hidden="true" />
          <h1>Хан Зама</h1>
          <p>Открываем камеру…</p>
          <small>Разрешите доступ в запросе браузера</small>
        </div>
      ) : null}
      {mode === "scanning" || mode === "resolving" ? (
        <>
          <div className="ar-qr-guide" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </div>
          <div className="ar-camera-instruction" role="status">
            <ScanLine size={24} aria-hidden="true" />
            <h1>{mode === "resolving" ? "Открываем открытку…" : "Наведите на QR-код"}</h1>
            <p>Затем наведите камеру на фотографию</p>
            {message ? <p className="ar-pairing-warning">{message}</p> : null}
          </div>
        </>
      ) : null}
      {mode === "error" || mode === "card-error" ? (
        <div className="ar-camera-launch ar-camera-error" role="alert">
          <Camera size={36} aria-hidden="true" />
          <h1>{mode === "card-error" ? "Открытка недоступна" : "Камера не запустилась"}</h1>
          <p>{message}</p>
          <Button type="button" onClick={() => void startScanning()}>
            Повторить
          </Button>
        </div>
      ) : null}
      <footer className="ar-camera-footnote">
        <ShieldCheck size={16} aria-hidden="true" />
        Кадры остаются на устройстве
      </footer>
    </main>
  );
}
