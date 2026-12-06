import { GiftClipPicker, GiftRecipientEditor } from "./GiftRecipientEditor";
import { GiftMediaCatalog } from "./GiftMediaCatalog";
import { collection, loadGiftMedia, recordGiftUse, type GiftClip, type GiftSound } from "./giftMedia";
import { ConsentDetails } from "../../../shared/ui/ConsentDetails";
import { BrandLogo } from "../../../shared/ui/BrandLogo";
import { getPostcardTemplate } from "../postcardTemplates";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { Check, Copy, Download, Film, LockKeyhole, RefreshCw, Upload } from "lucide-react";
import { Link, UNSAFE_NavigationContext, useNavigate, useParams, type Navigator } from "react-router-dom";
import { Button } from "../../../shared/ui";
import {
  createEditToken,
  postcardEditLink,
  readEditToken,
  readPendingUploadId,
  rememberPendingUploadId,
  clearPendingUploadId,
} from "./postcardBuyerAccess";
import { registerBuyerHistoryGuard } from "./postcardBuyerHistory";
import { compressBuyerVideo, inspectBuyerVideo, postcardVideoMaxBytes } from "./postcardBuyerMedia";
import {
  PostcardBuyerApi,
  PostcardBuyerError,
  publicCardTokenPattern,
  uploadSignedBlob,
  type BuyerMode,
  type BuyerSnapshot,
  type BuyerUpload,
  type BuyerVideoMetadata,
} from "./postcardBuyerApi";
import "./PostcardBuyerPage.css";

const stageNames: Record<string, string> = {
  marker_analysis: "Проверяем изображение открытки",
  video_inspection: "Проверяем видео",
  video_transcode: "Подготавливаем видео",
  marker_compilation: "Подготавливаем распознавание",
  thumbnail_generation: "Создаём предпросмотр",
};
type PickedVideo = { source: File; file: File; metadata: BuyerVideoMetadata; url: string; key: string };
type PendingUpload = { inputKey: string; requestId: string; registration?: BuyerUpload; uploaded: boolean };

export function PostcardBuyerRoute() {
  const { publicToken = "" } = useParams();
  return <PostcardBuyerPage key={publicToken} publicToken={publicToken} />;
}

export function PostcardBuyerPage({ publicToken }: { publicToken: string }) {
  const validToken = publicCardTokenPattern.test(publicToken);
  const api = useMemo(() => new PostcardBuyerApi(), []);
  const navigate = useNavigate();
  const initialAccess = useMemo(() => {
    if (!publicCardTokenPattern.test(publicToken))
      return { token: null, error: "Ссылка открытки повреждена. Отсканируйте QR на открытке заново." };
    try {
      return { token: readEditToken(publicToken), error: "" };
    } catch (error) {
      return { token: null, error: readableError(error) };
    }
  }, [publicToken]);
  const [editToken, setEditToken] = useState(initialAccess.token);
  const [snapshot, setSnapshot] = useState<BuyerSnapshot | null>(null);
  const [loading, setLoading] = useState(validToken);
  const [error, setError] = useState(initialAccess.error);
  const [notice, setNotice] = useState("");
  const [shopCode, setShopCode] = useState("");
  const [mode, setMode] = useState<BuyerMode>("frame");
  const [picked, setPicked] = useState<PickedVideo | null>(null);
  const [compressionProgress, setCompressionProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState<"claim" | "inspect" | "upload" | "publish" | "refresh" | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [completedInput, setCompletedInput] = useState<string | null>(null);
  const [pollingError, setPollingError] = useState("");
  const [uploadInterrupted, setUploadInterrupted] = useState(false);
  const [failedPreviewUrl, setFailedPreviewUrl] = useState<string | null>(null);
  const operation = useRef<AbortController | null>(null);
  const pendingUpload = useRef<PendingUpload | null>(null);
  const owned = Boolean(snapshot?.owned && editToken);
  const inputKey = picked ? `${picked.key}:${mode}` : null;
  const changed = Boolean(
    owned && snapshot && (mode !== snapshot.card.mode || (picked && completedInput !== inputKey)),
  );
  const processing = snapshot?.card.state === "processing";
  const processingFailed = Boolean(
    snapshot?.jobs?.some((job) => job.status === "failed" || job.status === "cancelled"),
  );
  const processedPreview =
    (snapshot?.card.state === "ready" || snapshot?.card.state === "published") &&
    (!picked || completedInput === inputKey) &&
    mode === snapshot.card.mode;
  const videoUrl = processedPreview
    ? (snapshot?.videoPreviewUrl ?? picked?.url ?? null)
    : (picked?.url ?? snapshot?.videoPreviewUrl ?? null);
  const previewAvailable = Boolean(videoUrl && failedPreviewUrl !== videoUrl);

  useEffect(() => () => operation.current?.abort(), []);
  useEffect(
    () => () => {
      if (picked?.url) URL.revokeObjectURL(picked.url);
    },
    [picked],
  );
  useEffect(() => {
    if (!publicCardTokenPattern.test(publicToken)) return;
    const controller = new AbortController();
    api
      .lookup(publicToken, initialAccess.token, controller.signal)
      .then((data) => {
        setSnapshot(data);
        setMode(data.card.mode);
        if (!initialAccess.error) setError("");
      })
      .catch((problem) => {
        if (!controller.signal.aborted) setError(readableError(problem));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, publicToken, initialAccess]);

  useEffect(() => {
    if (!processing || !owned || !editToken || processingFailed) return;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const data = await api.state(publicToken, editToken, controller.signal);
        setSnapshot(data);
        setPollingError("");
      } catch (problem) {
        if (!controller.signal.aborted) setPollingError(readableError(problem));
      }
      if (!controller.signal.aborted) timeout = setTimeout(() => void poll(), 4000);
    };
    timeout = setTimeout(() => void poll(), 1500);
    return () => {
      controller.abort();
      if (timeout) clearTimeout(timeout);
    };
  }, [api, publicToken, editToken, processing, owned, processingFailed]);

  useEffect(() => {
    if (snapshot?.card.state === "published" && snapshot.card.publicSlug)
      navigate(`/ar/${snapshot.card.publicSlug}`, { replace: true });
  }, [snapshot, navigate]);

  useBuyerDepartureGuard(snapshot?.card.state !== "published" && Boolean(busy || changed), Boolean(busy));

  const begin = (kind: NonNullable<typeof busy>) => {
    operation.current?.abort();
    const controller = new AbortController();
    operation.current = controller;
    setBusy(kind);
    setError("");
    setNotice("");
    return controller;
  };
  const finish = (controller: AbortController) => {
    if (!controller.signal.aborted) setBusy(null);
  };
  const claim = async (event: FormEvent) => {
    event.preventDefault();
    if (!/^(?:[0-9]{4}|[A-F0-9]{12})$/.test(shopCode.replace(/[\s·-]+/g, "").toUpperCase())) return;
    const controller = begin("claim");
    try {
      const token = editToken ?? createEditToken(publicToken);
      setEditToken(token);
      const data = await api.claim(publicToken, shopCode, token, controller.signal);
      setSnapshot(data);
      setMode(data.card.mode);
      setShopCode("");
      setNotice("Код принят. Выберите видео.");
    } catch (problem) {
      if (!controller.signal.aborted) setError(readableError(problem));
    } finally {
      finish(controller);
    }
  };
  const [selectedClip, setSelectedClip] = useState<GiftClip>(collection[0]);
  const [giftEditing, setGiftEditing] = useState(false);
  const [rightsAccepted, setRightsAccepted] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [sound, setSound] = useState<GiftSound>();
  const [frame, setFrame] = useState<File>();
  const [mixOriginal, setMixOriginal] = useState(false);
  const [volume, setVolume] = useState(1);
  const pickVideo = async (
    input?: File | GiftClip,
    audioChoice: GiftSound | "original" | "previous" | undefined = sound,
  ) => {
    const keepCurrentAudio = audioChoice === "previous";
    let soundtrack = typeof audioChoice === "object" ? audioChoice : undefined;
    if (!owned || !rightsAccepted || !input || !snapshot || snapshot.card.state === "published") return false;
    const controller = begin("inspect");
    setCompressionProgress(null);
    try {
      const selected = input instanceof File ? input : await loadGiftMedia(input, "mp4", controller.signal);
      let file = selected;
      if (keepCurrentAudio) {
        let track = picked?.file;
        if (!track && owned && snapshot.videoPreviewUrl) {
          const response = await fetch(snapshot.videoPreviewUrl, { signal: controller.signal, credentials: "omit" });
          if (!response.ok) throw new Error("Видео открытки недоступно. Обновите страницу и повторите.");
          const blob = await response.blob();
          track = new File([blob], "postcard-video.mp4", { type: blob.type || "video/mp4" });
        }
        if (!track) throw new Error("Сначала выберите видео со звуком.");
        soundtrack = { file: track, title: "Звук предыдущего видео" };
      }
      const music = soundtrack
        ? "file" in soundtrack
          ? soundtrack.file
          : await loadGiftMedia(soundtrack.clip, "m4a", controller.signal)
        : undefined;
      const maxBytes = Math.min(snapshot.limits.maxVideoBytes, postcardVideoMaxBytes);
      const original = await inspectBuyerVideo(
        file,
        { ...snapshot.limits, maxVideoBytes: 100 * 1024 * 1024 },
        controller.signal,
      );
      if (music || frame) {
        const { mixGiftVideo } = await import("./mixGiftVideo");
        file = await mixGiftVideo(
          file,
          music,
          frame,
          keepCurrentAudio ? 1 : volume,
          controller.signal,
          !keepCurrentAudio && mixOriginal,
        );
      }
      const edited =
        file === selected
          ? original
          : await inspectBuyerVideo(file, { ...snapshot.limits, maxVideoBytes: 100 * 1024 * 1024 }, controller.signal);
      const prepared = await compressBuyerVideo(file, edited, maxBytes, controller.signal, setCompressionProgress);
      const metadata =
        prepared === file
          ? edited
          : await inspectBuyerVideo(prepared, { ...snapshot.limits, maxVideoBytes: maxBytes }, controller.signal);
      if (controller.signal.aborted) return false;
      if (keepCurrentAudio) {
        setMixOriginal(false);
        setVolume(1);
      }
      if (snapshot.card.giftFormat) setMode("full");
      setSound(soundtrack);
      if (!(input instanceof File)) recordGiftUse(input);
      else if (soundtrack && "clip" in soundtrack) recordGiftUse(soundtrack.clip);
      setPicked({
        source: selected,
        file: prepared,
        metadata,
        url: URL.createObjectURL(prepared),
        key: JSON.stringify(metadata),
      });
      setCompletedInput(null);
      setUploadInterrupted(false);
      pendingUpload.current = null;
      return true;
    } catch (problem) {
      if (!controller.signal.aborted) setError(readableError(problem));
      return false;
    } finally {
      finish(controller);
    }
  };
  function chooseSound(next: GiftSound) {
    if ("file" in next && next.file.size > 100 * 1024 * 1024) {
      setError("Выберите файл до 100 МБ.");
      return;
    }
    if (picked?.source) void pickVideo(picked?.source, next);
    else {
      setSound(next);
      setError("");
      setNotice("Теперь выберите видео для этой дорожки.");
    }
  }
  const sendVideo = async () => {
    if (!rightsAccepted || !picked || !snapshot || !editToken || !inputKey || snapshot.card.state === "published")
      return;
    const controller = begin("upload");
    setUploadProgress(null);
    try {
      let pending = pendingUpload.current;
      if (!pending || pending.inputKey !== inputKey) {
        pending = {
          inputKey,
          requestId: readPendingUploadId(publicToken, inputKey) ?? crypto.randomUUID(),
          uploaded: false,
        };
        rememberPendingUploadId(publicToken, inputKey, pending.requestId);
        pendingUpload.current = pending;
      }
      if (!pending.uploaded) {
        pending.registration = await api.upload(
          publicToken,
          editToken,
          pending.requestId,
          mode,
          picked.metadata,
          controller.signal,
        );
        setUploadProgress(0);
        // The marker is the publisher's immutable printed PNG. The buyer sends only video.
        await uploadSignedBlob(
          pending.registration.video.signedUrl,
          new Blob([picked.file], { type: picked.metadata.mimeType }),
          setUploadProgress,
          controller.signal,
          pending.registration.video.headers,
        );
        pending.uploaded = true;
      }
      if (!pending.registration) throw new PostcardBuyerError("upload_incomplete");
      const data = await api.completeUpload(publicToken, editToken, pending.registration.uploadId, controller.signal);
      setSnapshot(data);
      setCompletedInput(inputKey);
      clearPendingUploadId(publicToken);
      pendingUpload.current = null;
      setUploadInterrupted(false);
    } catch (problem) {
      if (
        problem instanceof PostcardBuyerError &&
        ["upload_expired", "request_conflict", "upload_superseded"].includes(problem.code)
      ) {
        clearPendingUploadId(publicToken);
        pendingUpload.current = null;
      }
      if (!controller.signal.aborted) {
        setError(readableError(problem));
        setUploadInterrupted(true);
      }
    } finally {
      finish(controller);
    }
  };
  const refresh = async () => {
    api.clearPreviewCache();
    const controller = begin("refresh");
    try {
      const data =
        owned && editToken
          ? await api.state(publicToken, editToken, controller.signal)
          : await api.lookup(publicToken, editToken, controller.signal);
      setSnapshot(data);
      if (!picked) setMode(data.card.mode);
      setPollingError("");
    } catch (problem) {
      if (!controller.signal.aborted) setError(readableError(problem));
    } finally {
      finish(controller);
    }
  };
  const publish = async () => {
    if (!editToken || snapshot?.card.state !== "ready" || changed || !previewAvailable) return;
    const controller = begin("publish");
    try {
      const data = await api.publish(publicToken, editToken, controller.signal);
      setSnapshot(data);
      setNotice("Открытка сохранена.");
    } catch (problem) {
      if (!controller.signal.aborted) setError(readableError(problem));
    } finally {
      finish(controller);
    }
  };
  const backup = useCallback(
    async (download: boolean) => {
      if (!editToken) return;
      const link = postcardEditLink(publicToken, editToken);
      try {
        if (download) {
          const file = new Blob(
            [
              `Хан Зама — личная ссылка настройки открытки\n\n${link}\n\nПо этой ссылке можно продолжить настройку до сохранения открытки.\n`,
            ],
            { type: "text/plain;charset=utf-8" },
          );
          const url = URL.createObjectURL(file);
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = "Хан-Зама-доступ-к-открытке.txt";
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          setNotice("Файл с личной ссылкой подготовлен. Сохраните его в надёжном месте.");
        } else {
          await navigator.clipboard.writeText(link);
          setNotice("Личная ссылка скопирована. Сохраните её для управления своим видео.");
        }
      } catch {
        setError("Не удалось скопировать ссылку. Скачайте файл доступа другой кнопкой.");
      }
    },
    [publicToken, editToken],
  );

  const state = snapshot?.card.state;
  const normalizedShopCode = shopCode.replace(/[\s·-]+/g, "").toUpperCase();
  const validShopCode = /^(?:[0-9]{4}|[A-F0-9]{12})$/.test(normalizedShopCode);
  const step = !owned ? 0 : state === "ready" || state === "published" ? 2 : 1;
  const editing = state === "claimed" || Boolean(picked && completedInput !== inputKey) || processingFailed;
  const giftFormat = snapshot?.card.giftFormat;
  const permissions = (
    <>
      <label>
        <input
          type="checkbox"
          disabled={Boolean(busy)}
          checked={rightsAccepted}
          onChange={(e) => setRightsAccepted(e.target.checked)}
        />{" "}
        {giftFormat
          ? "Подтверждаю право использовать эти материалы в подарке"
          : "Подтверждаю право добавить материалы в эту открытку"}
      </label>
      <ConsentDetails>
        Получатель сможет открыть работу по QR-коду и передать ссылку. Если в кадре другие люди, у меня есть необходимые
        разрешения на такой показ.
      </ConsentDetails>
    </>
  );
  const videoEditor = snapshot ? (
    <section className="postcard-buyer-panel">
      {!giftFormat && <h2>Выберите видео</h2>}
      {!giftEditing && permissions}
      {giftFormat ? (
        <GiftRecipientEditor
          editing={giftEditing}
          setEditing={setGiftEditing}
          clip={selectedClip}
          setClip={setSelectedClip}
          disabled={!rightsAccepted || Boolean(busy) || (processing && !processingFailed)}
          prepare={pickVideo}
          previewUrl={videoUrl ?? undefined}
          duration={picked?.metadata.durationSeconds}
          onVideoReady={() => setFailedPreviewUrl(null)}
          onVideoError={() => setFailedPreviewUrl(videoUrl)}
        />
      ) : (
        <>
          <details onToggle={(event) => setCatalogOpen(event.currentTarget.open)}>
            <summary>Каталог видео, музыка и оформление</summary>
            <fieldset disabled={!rightsAccepted || Boolean(busy) || (processing && !processingFailed)}>
              {catalogOpen && (
                <GiftMediaCatalog onClip={(clip) => void pickVideo(clip, "original")} onSound={chooseSound} />
              )}
              <label>
                Своя песня или звук из другого видео
                <input
                  type="file"
                  accept="audio/*,video/mp4,video/quicktime,video/webm"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (file) chooseSound({ file, title: file.name });
                  }}
                />
              </label>
              {sound && (
                <p role="status">
                  Звук: {sound.title}. {mixOriginal ? "С исходным звуком видео." : "Вместо исходного звука видео."}
                  <button
                    type="button"
                    onClick={() => {
                      if (picked?.source) void pickVideo(picked?.source, "original");
                      else setSound(undefined);
                    }}
                  >
                    Вернуть исходный звук
                  </button>
                </p>
              )}
              {sound && (
                <fieldset>
                  <legend>Настройки для следующего монтажа</legend>
                  <label>
                    <input type="checkbox" checked={mixOriginal} onChange={(e) => setMixOriginal(e.target.checked)} />{" "}
                    Смешать с исходным звуком видео
                  </label>
                  <label>
                    Громкость дорожки {Math.round(volume * 100)}%
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={volume}
                      onChange={(e) => setVolume(Number(e.target.value))}
                    />
                  </label>
                  {picked?.source && (
                    <button type="button" onClick={() => void pickVideo(picked?.source)}>
                      Применить звук
                    </button>
                  )}
                </fieldset>
              )}
              <label>
                Рамка поверх видео (прозрачный PNG){" "}
                <input type="file" accept="image/png" onChange={(e) => setFrame(e.target.files?.[0])} />
              </label>
              <p>
                Выберите оформление, затем видео. Монтаж займёт примерно столько же времени, сколько длится ролик.
                Держите вкладку открытой.
              </p>
            </fieldset>
          </details>
          <label
            className={`btn ${picked ? "btn-ghost" : "btn-primary"} postcard-buyer-picker ${busy || (processing && !processingFailed) ? "postcard-buyer-picker-disabled" : ""}`}
          >
            <Film size={18} />
            <span>{picked ? "Выбрать другое видео" : "Выбрать видео"}</span>
            <input
              className="sr-only"
              type="file"
              accept="video/mp4,video/quicktime,video/webm,.mp4,.m4v,.mov,.webm"
              aria-label="Выбрать видео для открытки"
              disabled={!rightsAccepted || Boolean(busy) || (processing && !processingFailed)}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                void pickVideo(file);
              }}
            />
          </label>
          {videoUrl && (
            <label className="btn btn-ghost postcard-buyer-picker">
              Заменить видео, оставить звук
              <input
                type="file"
                className="sr-only"
                accept="video/mp4,video/quicktime,video/webm,.mov,.m4v"
                disabled={!rightsAccepted || Boolean(busy) || (processing && !processingFailed)}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void pickVideo(file, "previous");
                }}
              />
            </label>
          )}
          <p className="postcard-buyer-hint">
            MP4, MOV или WebM · сжимаем перед отправкой до{" "}
            {Math.floor(Math.min(snapshot.limits.maxVideoBytes, postcardVideoMaxBytes) / 1024 / 1024)} МБ · до{" "}
            {Math.floor(snapshot.limits.maxVideoSeconds)} секунд.
          </p>
          {(picked || videoUrl) && (
            <>
              <fieldset
                className="postcard-buyer-modes"
                disabled={!rightsAccepted || Boolean(busy) || (processing && !processingFailed)}
              >
                <legend className="sr-only">Область видео</legend>
                {(["frame", "full"] as const).map((value) => (
                  <label
                    className={
                      mode === value ? "postcard-buyer-mode postcard-buyer-mode-selected" : "postcard-buyer-mode"
                    }
                    key={value}
                  >
                    <input
                      type="radio"
                      name="postcard-video-mode"
                      value={value}
                      checked={mode === value}
                      onChange={() => setMode(value)}
                    />
                    <span>
                      <strong>{value === "frame" ? "Внутри рамки" : "На всю открытку"}</strong>
                    </span>
                  </label>
                ))}
              </fieldset>
            </>
          )}
        </>
      )}
      {giftEditing && (
        <details className="gift-recipient-rights">
          <summary>Условия использования</summary>
          {permissions}
        </details>
      )}
      {picked && !giftFormat && (
        <p className="postcard-buyer-file">
          {picked.file.name}
          <small>
            {Math.ceil(picked.file.size / 1024 / 1024)} МБ · {Math.ceil(picked.metadata.durationSeconds)} с
          </small>
        </p>
      )}
      {busy === "inspect" && (
        <p role="status">
          {compressionProgress === null
            ? "Читаем выбранное видео…"
            : `Сжимаем видео: ${Math.round(compressionProgress * 100)}%`}
        </p>
      )}
      {busy === "upload" && (
        <div className="postcard-buyer-progress" role="status">
          <p>{uploadProgress === null ? "Подготавливаем загрузку…" : `Загружаем видео: ${uploadProgress}%`}</p>
          <progress max={100} value={uploadProgress ?? undefined} aria-label="Загрузка видео" />
        </div>
      )}
      {picked && (!giftFormat || changed) && (!processing || processingFailed) && (
        <Button
          disabled={!rightsAccepted || Boolean(busy)}
          icon={<Upload size={18} />}
          onClick={() => void sendVideo()}
        >
          {busy === "upload"
            ? "Загружаем…"
            : error && uploadInterrupted
              ? "Повторить загрузку"
              : state === "published"
                ? "Заменить видео"
                : "Загрузить видео"}
        </Button>
      )}
      {picked && !busy && changed && <p className="postcard-buyer-hint">Видео пока видно только вам.</p>}
    </section>
  ) : null;
  return (
    <div
      className={`postcard-buyer-page${giftFormat ? " gift-recipient" : ""}${giftFormat && giftEditing ? " gift-recipient-editing" : ""}`}
    >
      <header className="postcard-buyer-header">
        <Link to="/" className="postcard-buyer-brand">
          <BrandLogo />
        </Link>
        <span>{giftFormat ? "Оживите свой подарок" : "Открытка с вашим видео"}</span>
      </header>
      <main className="postcard-buyer-main">
        {loading || (snapshot?.card.state === "published" && snapshot.card.publicSlug) ? (
          <section className="postcard-buyer-panel" aria-busy="true">
            <h1>Открываем открытку</h1>
            <p role="status">Проверяем QR и доступ…</p>
          </section>
        ) : !snapshot ? (
          <section className="postcard-buyer-panel">
            <h1>Не удалось открыть открытку</h1>
            <p role="alert">{error}</p>
            <Button
              onClick={() => void refresh()}
              disabled={Boolean(busy) || !publicCardTokenPattern.test(publicToken)}
              icon={<RefreshCw size={18} />}
            >
              Повторить
            </Button>
          </section>
        ) : (
          <>
            <div className="postcard-buyer-heading">
              <h1>
                {giftEditing
                  ? "Редактор"
                  : (giftFormat ??
                    (owned
                      ? state === "published"
                        ? "Ваш подарок готов"
                        : state === "ready"
                          ? "Проверьте открытку"
                          : "Добавьте своё видео"
                      : "Открытка с видео"))}
              </h1>
              {giftFormat && !giftEditing && (
                <p className="gift-recipient-intro">
                  После сохранения отсканируйте QR и наведите камеру на наклейку — заиграет ваше видео.
                </p>
              )}
              {!giftEditing && (
                <ol className="postcard-buyer-steps" aria-label="Подготовка открытки">
                  {["Код", "Видео", state === "published" ? "Готово" : "Проверка"].map((label, index) => (
                    <li
                      key={index}
                      aria-current={step === index ? "step" : undefined}
                      className={step >= index ? "is-active" : ""}
                    >
                      <span aria-hidden="true">{step > index ? <Check size={14} /> : index + 1}</span>
                      {label}
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <div
              className={`postcard-buyer-layout ${owned ? "postcard-buyer-layout-owned" : "postcard-buyer-layout-activation"}`}
            >
              {!giftEditing && (
                <section
                  className={`postcard-buyer-preview-section ${giftFormat ? "gift-recipient-marker" : ""} ${owned && !videoUrl ? "postcard-buyer-preview-small" : ""}`}
                  aria-label="Предпросмотр открытки"
                >
                  {giftFormat ? (
                    owned && videoUrl && !picked ? (
                      <video
                        className="gift-recipient-player"
                        src={videoUrl}
                        controls
                        playsInline
                        preload="metadata"
                        aria-label="Предпросмотр вашего видео"
                        onLoadedData={() => setFailedPreviewUrl(null)}
                        onError={() => setFailedPreviewUrl(videoUrl)}
                      />
                    ) : snapshot.previewImageUrl ? (
                      <img
                        className="gift-recipient-marker-image"
                        src={snapshot.previewImageUrl}
                        alt="Ваша печатная открытка"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <p>Изображение макета временно недоступно.</p>
                    )
                  ) : (
                    <PostcardPreview
                      imageUrl={snapshot.previewImageUrl}
                      videoUrl={owned ? videoUrl : null}
                      frame={getPostcardTemplate(snapshot.card.templateCode).previewFrame ?? snapshot.card.frame}
                      mode={mode}
                      onVideoError={() => setFailedPreviewUrl(videoUrl)}
                      onVideoReady={() => setFailedPreviewUrl(null)}
                    />
                  )}
                  {owned && videoUrl && !giftFormat && (
                    <p className="postcard-buyer-hint">
                      {mode === "frame" ? "Видео внутри рамки" : "Видео на всю открытку"} · края могут обрезаться.
                    </p>
                  )}
                </section>
              )}
              <div className="postcard-buyer-controls">
                {notice && (
                  <p role="status" className="postcard-buyer-notice">
                    <Check size={18} />
                    {notice}
                  </p>
                )}
                {error && (
                  <div className="postcard-buyer-error" role="alert">
                    <p>{error}</p>
                    {error.includes("попыток") && <p>Повторите позже; код магазина заново не сохраняется.</p>}
                  </div>
                )}
                {!owned ? (
                  state === "available" ? (
                    <section className="postcard-buyer-panel">
                      <h2>Активируйте открытку</h2>

                      <form onSubmit={(event) => void claim(event)} className="postcard-buyer-form">
                        <label htmlFor="postcard-shop-code">Код с вкладыша</label>
                        <input
                          className="field-control"
                          id="postcard-shop-code"
                          value={shopCode}
                          onChange={(event) => setShopCode(event.target.value)}
                          autoComplete="off"
                          inputMode="numeric"
                          spellCheck={false}
                          maxLength={64}
                          required
                          disabled={Boolean(busy)}
                          placeholder="4 цифры"
                          autoFocus={!giftFormat}
                        />
                        <Button
                          type="submit"
                          disabled={Boolean(busy) || !validShopCode}
                          icon={<LockKeyhole size={18} />}
                        >
                          {busy === "claim" ? "Закрепляем открытку…" : "Активировать открытку"}
                        </Button>
                      </form>
                      <p className="postcard-buyer-hint">Код — на вкладыше. Регистрация не нужна.</p>
                      {giftFormat && <GiftClipPicker clip={selectedClip} select={setSelectedClip} />}
                    </section>
                  ) : (
                    <section className="postcard-buyer-panel">
                      <LockKeyhole size={26} />
                      <h2>
                        {state === "published"
                          ? "Открываем ваш подарок"
                          : state === "unavailable"
                            ? "Открытка пока недоступна"
                            : "Открытка уже закреплена"}
                      </h2>
                      <p>
                        {state === "unavailable"
                          ? "Открытка пока недоступна. Обратитесь в магазин."
                          : "Если это ваша открытка, откройте сохранённую личную ссылку управления. Код магазина не открывает доступ к чужому видео."}
                      </p>
                      {state === "published" && snapshot.card.publicSlug && (
                        <Link className="btn btn-primary" to={`/ar/${snapshot.card.publicSlug}`}>
                          Открыть подарок
                        </Link>
                      )}
                      <Button variant="quiet" onClick={() => void refresh()} disabled={Boolean(busy)}>
                        Обновить состояние
                      </Button>
                    </section>
                  )
                ) : (
                  <>
                    {editing || giftFormat ? (
                      videoEditor
                    ) : (
                      <details className="postcard-buyer-editor">
                        <summary>Изменить видео</summary>
                        {videoEditor}
                      </details>
                    )}
                    {(processing || state === "ready" || state === "published") && (
                      <section className="postcard-buyer-panel" aria-label="Готовность подарка">
                        <h2>
                          {state === "published"
                            ? "Можно дарить"
                            : state === "ready"
                              ? "Готово к сохранению"
                              : processingFailed
                                ? "Нужно другое видео"
                                : "Подготавливаем подарок"}
                        </h2>
                        {processing && (
                          <>
                            <p>
                              {processingFailed
                                ? "Обработка не завершилась. Выберите видео заново и повторите загрузку."
                                : "Это займёт несколько минут. Страницу можно оставить открытой."}
                            </p>
                            <ul className="postcard-buyer-jobs">
                              {snapshot.jobs?.map((job, index) => (
                                <li key={`${job.stage}-${index}`}>
                                  <span>{stageNames[job.stage] ?? "Подготовка открытки"}</span>
                                  <strong>
                                    {job.status === "succeeded"
                                      ? "Готово"
                                      : job.status === "failed" || job.status === "cancelled"
                                        ? "Не завершено"
                                        : job.status === "processing" || job.status === "running"
                                          ? `${Math.round(job.progress)}%`
                                          : "В очереди"}
                                  </strong>
                                </li>
                              ))}
                            </ul>
                          </>
                        )}
                        {pollingError && <p role="alert">{pollingError}</p>}
                        {state === "ready" && (
                          <>
                            <p>После сохранения QR откроет просмотр. Видео и область показа изменить уже нельзя.</p>
                            {changed && (
                              <p className="postcard-buyer-hint">
                                Вы изменили видео или область показа. Сначала загрузите выбранный вариант.
                              </p>
                            )}
                            {!previewAvailable && (
                              <p role="alert">
                                Предпросмотр видео временно недоступен. Обновите состояние и проверьте видео перед
                                публикацией.
                              </p>
                            )}
                            <Button
                              onClick={() => void publish()}
                              disabled={Boolean(busy) || changed || !previewAvailable}
                            >
                              {busy === "publish" ? "Сохраняем…" : "Сохранить открытку"}
                            </Button>
                          </>
                        )}
                        {state === "published" && snapshot.card.publicSlug && (
                          <>
                            <p>Подарите открытку получателю. Её QR откроет просмотр без регистрации.</p>
                            <Link className="btn btn-primary" to={`/ar/${snapshot.card.publicSlug}`}>
                              Посмотреть подарок
                            </Link>
                          </>
                        )}
                        {(processing || (state === "ready" && !previewAvailable)) && (
                          <Button
                            variant="quiet"
                            icon={<RefreshCw size={17} />}
                            disabled={Boolean(busy)}
                            onClick={() => void refresh()}
                          >
                            Обновить состояние
                          </Button>
                        )}
                      </section>
                    )}
                    <details className="postcard-buyer-access">
                      <summary>Сохранить доступ к видео</summary>
                      <h2>
                        <LockKeyhole size={18} />
                        Сохраните доступ к своему видео
                      </h2>
                      <p>Личная ссылка позволяет вернуться к настройке до сохранения открытки.</p>
                      <div>
                        <Button
                          variant="ghost"
                          icon={<Copy size={17} />}
                          disabled={Boolean(busy)}
                          onClick={() => void backup(false)}
                        >
                          Скопировать личную ссылку
                        </Button>
                        <Button
                          variant="quiet"
                          icon={<Download size={17} />}
                          disabled={Boolean(busy)}
                          onClick={() => void backup(true)}
                        >
                          Скачать файл доступа
                        </Button>
                      </div>
                    </details>
                  </>
                )}
              </div>
            </div>
          </>
        )}
        <footer className="postcard-buyer-footer">
          <Link to="/privacy">Конфиденциальность</Link>
          <span>Хан Зама</span>
        </footer>
      </main>
    </div>
  );
}

function PostcardPreview({
  imageUrl,
  videoUrl,
  frame,
  mode,
  onVideoError,
  onVideoReady,
}: {
  imageUrl?: string | null;
  videoUrl: string | null;
  frame: BuyerSnapshot["card"]["frame"] & { borderRadius?: string };
  mode: BuyerMode;
  onVideoError: () => void;
  onVideoReady: () => void;
}) {
  const viewport = mode === "full" ? { x: 0, y: 0, width: 1, height: 1 } : frame;
  const style: CSSProperties = {
    left: `${viewport.x * 100}%`,
    top: `${viewport.y * 100}%`,
    width: `${viewport.width * 100}%`,
    height: `${viewport.height * 100}%`,
    borderRadius: mode === "frame" ? frame.borderRadius : undefined,
  };
  return (
    <div className="postcard-buyer-preview">
      {imageUrl ? (
        <img src={imageUrl} alt="Ваша печатная открытка" referrerPolicy="no-referrer" />
      ) : (
        <div className="postcard-buyer-preview-unavailable">
          <p>Изображение открытки временно недоступно.</p>
        </div>
      )}
      {videoUrl && (
        <video
          key={videoUrl}
          src={videoUrl}
          style={style}
          controls
          controlsList="nodownload"
          playsInline
          preload="metadata"
          aria-label="Предпросмотр вашего видео"
          onError={onVideoError}
          onLoadedData={onVideoReady}
        />
      )}
    </div>
  );
}

function readableError(error: unknown) {
  if (error instanceof PostcardBuyerError && error.retryAfterSeconds)
    return `${error.message} Повторите через ${Math.ceil(error.retryAfterSeconds)} с.`;
  return error instanceof Error ? error.message : "Не удалось выполнить действие. Повторите немного позже.";
}

/** Keep a selected File and its upload controller mounted until navigation is confirmed. */
function useBuyerDepartureGuard(active: boolean, uploading: boolean) {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const guard = useRef({ active, uploading });
  useLayoutEffect(() => {
    guard.current = { active, uploading };
  }, [active, uploading]);
  useEffect(() => installBuyerDepartureGuard(navigator, guard), [navigator]);
}

/** BrowserRouter has no blocker API: wrap only this mounted buyer lifetime and restore on cleanup. */
function installBuyerDepartureGuard(navigator: Navigator, guard: { current: { active: boolean; uploading: boolean } }) {
  const readIndex = (state: unknown): number | null =>
    state && typeof state === "object" && "idx" in state && typeof state.idx === "number" ? state.idx : null;
  let currentIndex = readIndex(window.history.state);
  let restoring: { originalIndex: number; delta: number } | null = null;
  let allowedPopIndex: number | null = null;
  const confirm = () =>
    !guard.current.active ||
    window.confirm(
      guard.current.uploading
        ? "Прервать подготовку или загрузку и уйти? Несохранённое видео не будет опубликовано."
        : "Уйти без загрузки? Выбранное видео и изменения области показа пока не сохранены.",
    );
  const originalPush = navigator.push;
  const originalReplace = navigator.replace;
  const push: typeof navigator.push = (...args) => {
    if (confirm()) {
      originalPush.apply(navigator, args);
      currentIndex = readIndex(window.history.state);
    }
  };
  const replace: typeof navigator.replace = (...args) => {
    if (confirm()) {
      originalReplace.apply(navigator, args);
      currentIndex = readIndex(window.history.state);
    }
  };
  navigator.push = push;
  navigator.replace = replace;
  const pop = (event: PopStateEvent) => {
    const targetIndex = readIndex(event.state);
    if (allowedPopIndex !== null && targetIndex === allowedPopIndex) {
      allowedPopIndex = null;
      currentIndex = targetIndex;
      return;
    }
    if (restoring) {
      // Suppress both the attempted POP and its restoration before BrowserRouter sees them.
      event.stopImmediatePropagation();
      if (targetIndex !== restoring.originalIndex) {
        if (targetIndex !== null) window.history.go(restoring.originalIndex - targetIndex);
        return;
      }
      const { delta, originalIndex } = restoring;
      restoring = null;
      if (confirm()) {
        allowedPopIndex = originalIndex - delta;
        window.history.go(-delta);
      }
      return;
    }
    if (!guard.current.active || currentIndex === null || targetIndex === null || currentIndex === targetIndex) {
      currentIndex = targetIndex;
      return;
    }
    event.stopImmediatePropagation();
    restoring = { originalIndex: currentIndex, delta: currentIndex - targetIndex };
    // Restore the exact history entry before asking; cancel never unmounts the File/upload state.
    window.history.go(restoring.delta);
  };
  const unload = (event: BeforeUnloadEvent) => {
    if (guard.current.active) {
      event.preventDefault();
      event.returnValue = "";
    }
  };
  const unregisterPop = registerBuyerHistoryGuard(pop);
  window.addEventListener("beforeunload", unload);
  return () => {
    if (navigator.push === push) navigator.push = originalPush;
    if (navigator.replace === replace) navigator.replace = originalReplace;
    unregisterPop();
    window.removeEventListener("beforeunload", unload);
  };
}
