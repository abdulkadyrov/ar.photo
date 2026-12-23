import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../../shared/ui";
import { BrandLogo } from "../../../shared/ui/BrandLogo";
import { devicePostcard, setDevicePostcard } from "./devicePostcard";
import { PostcardBuyerApi, publicCardTokenPattern } from "./postcardBuyerApi";

export function DevicePostcardPage({ printed, personal }: { printed: string; personal: string }) {
  const navigate = useNavigate();
  const valid = publicCardTokenPattern.test(printed) && publicCardTokenPattern.test(personal) && printed !== personal;
  const [enabled, setEnabled] = useState(() => valid && devicePostcard(printed) === personal);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removed, setRemoved] = useState(false);
  const change = async () => {
    setBusy(true);
    setError("");
    try {
      if (!enabled) {
        const api = new PostcardBuyerApi();
        const [from, to] = await Promise.all([api.lookup(printed), api.lookup(personal)]);
        if (
          from.card.state !== "published" ||
          from.card.giftFormat ||
          to.card.giftFormat ||
          from.card.templateCode !== to.card.templateCode ||
          to.card.state === "unavailable"
        )
          throw new Error("Проверьте открытки. Нужны одинаковые макеты и доступная личная открытка.");
      }
      setDevicePostcard(printed, personal, !enabled);
      setEnabled(!enabled);
      setRemoved(enabled);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Не удалось изменить настройку. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="postcard-buyer-page device-postcard">
      <header className="postcard-buyer-header">
        <BrandLogo variant="wordmark" />
      </header>
      <main className="postcard-buyer-main" style={{ maxWidth: 480 }}>
        <section className="postcard-buyer-panel">
          <h1 style={{ marginBottom: 16 }}>Моё видео по QR</h1>
          {!valid ? (
            <p role="alert">Ссылка настройки повреждена. Откройте её целиком.</p>
          ) : (
            <>
              <p role="status">
                {enabled ? "Настройка включена. " : removed ? "Настройка отключена. " : ""}
                {removed ? (
                  "QR снова открывает исходное видео."
                ) : (
                  <>
                    По QR <strong>…{printed.slice(-6)}</strong> в этом браузере{" "}
                    {enabled ? "открывается" : "будет открываться"} ваша открытка <strong>…{personal.slice(-6)}</strong>
                    .
                  </>
                )}{" "}
                На других телефонах всё останется как прежде.
              </p>
              <p>
                {enabled
                  ? "Откройте свою открытку и добавьте видео. После публикации отсканируйте QR на бумаге."
                  : "Включите привязку в том браузере, где обычно открываете QR с камеры."}{" "}
                Сохраните эту ссылку для отключения или повторной настройки.
              </p>
              {error && <p role="alert">{error}</p>}
              <div className="postcard-buyer-form">
                {enabled && (
                  <Button full disabled={busy} onClick={() => navigate("/card/" + personal, { replace: true })}>
                    Открыть мою открытку
                  </Button>
                )}
                <Button full variant={enabled ? "ghost" : "primary"} disabled={busy} onClick={() => void change()}>
                  {busy ? "Проверяем…" : enabled ? "Отключить привязку" : "Привязать в этом браузере"}
                </Button>
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
