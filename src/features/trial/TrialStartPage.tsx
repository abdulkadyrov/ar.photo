import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, LoaderCircle } from "lucide-react";
import { BrandLogo } from "../../shared/ui/BrandLogo";
import { Button, Input } from "../../shared/ui";
import { useAuth } from "../auth/authContext";
import { getCatalogRepository } from "../catalog/catalogRepository";
import { getArItemRepository } from "../ar-items/arItemRepository";
import { MediaPairEditor } from "../media/MediaPairEditor";
import { MediaPicker, QuickCreatePage } from "../quick-start/QuickStartPage";
import { getPendingQuickStart } from "../quick-start/quickStartRepository";
import { clearTrialDraft, loadTrialDraft, saveTrialDraft, validateTrialFile, type TrialDraft } from "./trialDraft";
import { getTrialStatus } from "./trialStatus";
import "./TrialStartPage.css";

const emptyDraft = (): TrialDraft => ({ title: "Моё первое AR-фото", edits: {} });
export function TrialStartPage() {
  const auth = useAuth();
  const userId = auth.session?.user.id;
  // Changing account remounts all file state; a shared browser never crosses account scopes.
  return <TrialDraftPage key={userId ?? "guest"} userId={userId} authLoading={auth.status === "loading"} />;
}
function TrialDraftPage({ userId, authLoading }: { userId?: string; authLoading: boolean }) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState<TrialDraft>(emptyDraft);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const markerUrl = useFileUrl(draft.markerFile);
  const videoUrl = useFileUrl(draft.videoFile);
  useEffect(() => {
    let active = true;
    void loadTrialDraft(userId)
      .then(async (saved) => {
        if (saved && userId && !saved.ownerUserId) {
          saved.ownerUserId = userId;
          await saveTrialDraft(saved);
        }
        if (active && saved) setDraft(saved);
      })
      .catch(() => {
        if (active)
          setError(
            "Не удалось восстановить файлы на этом устройстве. Выберите их ещё раз. Перед регистрацией мы проверим сохранение.",
          );
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [userId]);
  const access = useQuery({
    queryKey: ["trial", "access", userId],
    enabled: Boolean(userId),
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const workspace = await getCatalogRepository().getWorkspace(userId!);
      const status = await getTrialStatus(workspace.accountId);
      const existingItem = status.itemId
        ? await getArItemRepository()
            .getItem(workspace.accountId, status.itemId)
            .catch(() => null)
        : null;
      return { workspace, status, existingItem };
    },
  });
  const persist = async (next: TrialDraft) => {
    await saveTrialDraft({ ...next, ownerUserId: userId });
  };
  const proceed = async (destination: "register" | "login") => {
    if (!draft.markerFile || !draft.videoFile || saving) return;
    setSaving(true);
    setError("");
    try {
      await persist(draft);
      navigate(`/${destination}?next=${encodeURIComponent("/try")}`);
    } catch {
      setError(
        "Не удалось сохранить фото и видео перед входом. Освободите место на устройстве или откройте сайт в обычной вкладке и повторите.",
      );
    } finally {
      setSaving(false);
    }
  };
  const pick = (kind: "marker" | "video", file?: File) => {
    if (!file) return;
    try {
      validateTrialFile(file, kind);
      const next = {
        ...draft,
        [kind === "marker" ? "markerFile" : "videoFile"]: file,
        edits: kind === "marker" ? { ...draft.edits, markerCrop: undefined } : { ...draft.edits, video: undefined },
      };
      setDraft(next);
      setError("");
      void persist(next).catch(() =>
        setError("Файл выбран, но пока не сохранён на устройстве. Перед входом попробуем снова."),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось выбрать файл.");
    }
  };
  if (!loaded || authLoading || (userId && access.isPending)) {
    return (
      <TrialFrame>
        <div className="trial-loading" role="status">
          <LoaderCircle className="animate-spin" /> Подготавливаем вашу работу…
        </div>
      </TrialFrame>
    );
  }
  if (userId && access.error) {
    return (
      <TrialFrame>
        <h1>Пробная работа пока недоступна</h1>
        <p role="alert">Не удалось проверить доступ. Файлы сохранены на этом устройстве.</p>
        <Button onClick={() => void access.refetch()}>Повторить</Button>
      </TrialFrame>
    );
  }
  if (userId && access.data) {
    const { status, existingItem } = access.data;
    const pending = getPendingQuickStart(userId);
    if (!status.eligible || !status.isDemo || status.upgraded) {
      return (
        <TrialFrame>
          <h1>Ваш кабинет уже открыт</h1>
          <p>Бесплатная деморабота доступна новым аккаунтам. В вашем кабинете создание работает по текущему пакету.</p>
          <Link className="btn btn-primary" to="/dashboard">
            Открыть кабинет
          </Link>
        </TrialFrame>
      );
    }
    if (
      status.itemId &&
      (status.expired || !pending) &&
      !(existingItem?.status === "draft" && draft.markerFile && draft.videoFile)
    ) {
      return (
        <TrialFrame>
          <h1>{status.expired ? "Срок демо завершён" : "Ваша деморабота уже создана"}</h1>
          <p>
            {status.expired
              ? "Работа остаётся в кабинете. Вы можете выбрать платный пакет и сохранить прежний QR-код."
              : "Продолжите работу в кабинете. Повторное создание не требуется."}
          </p>
          <Link className="btn btn-primary" to={existingItem ? `/items/${status.itemId}` : "/dashboard"}>
            Открыть работу
          </Link>
        </TrialFrame>
      );
    }
    return (
      <QuickCreatePage
        userId={userId}
        trialMode
        initialDraft={draft}
        initialDraftItemId={existingItem?.status === "draft" ? existingItem.id : undefined}
        onDraftChange={(next) => persist(next)}
        onPublished={() => clearTrialDraft()}
      />
    );
  }
  const canContinue = Boolean(draft.markerFile && draft.videoFile && draft.title.trim().length >= 2);
  return (
    <TrialFrame>
      <header className="trial-intro">
        <h1>Оживите своё фото</h1>
        <p>
          Одна фотография, одно видео. Бесплатно на 72 часа с момента готовности, с отметкой «Демо» и логотипом
          KHANZAMA.
        </p>
      </header>
      <section className="trial-form" aria-label="Пробная работа">
        <label className="trial-title">
          <span>Название работы</span>
          <Input
            value={draft.title}
            maxLength={160}
            onValueChange={(title) => setDraft((current) => ({ ...current, title }))}
          />
        </label>
        <div className="trial-pickers">
          <MediaPicker
            kind="marker"
            file={draft.markerFile}
            previewUrl={markerUrl}
            disabled={saving}
            onPick={(file) => pick("marker", file)}
          />
          <MediaPicker
            kind="video" artwork={markerUrl}
            file={draft.videoFile}
            previewUrl={videoUrl}
            disabled={saving}
            onPick={(file) => pick("video", file)}
          />
        </div>
        <p className="trial-file-limit">Фото до 25 МБ. Видео до 15 МБ — система подготовит его для просмотра.</p>
        <MediaPairEditor
          markerFile={draft.markerFile}
          videoFile={draft.videoFile}
          value={draft.edits}
          onChange={(edits) => setDraft((current) => ({ ...current, edits }))}
          disabled={saving}
        />
        {draft.markerFile && draft.videoFile ? (
          <p className="trial-preview-note">Это предпросмотр. После подготовки вы получите AR-ссылку и QR-код.</p>
        ) : null}
        {error ? (
          <p className="trial-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="trial-actions">
          <Button full disabled={!canContinue || saving} onClick={() => void proceed("register")}>
            {saving ? "Сохраняем файлы…" : "Создать аккаунт и продолжить"}
          </Button>
          <Button full variant="ghost" disabled={!canContinue || saving} onClick={() => void proceed("login")}>
            Уже есть аккаунт — войти
          </Button>
        </div>
        <p className="trial-local-note">
          До входа файлы остаются на этом устройстве. Выбор сохранится при регистрации в этом браузере, включая переход
          из письма. Локальная копия хранится до 7 дней или до готовности работы.
        </p>
        <button
          className="trial-clear"
          type="button"
          disabled={saving}
          onClick={() =>
            void clearTrialDraft()
              .then(() => {
                setDraft(emptyDraft());
                setError("");
              })
              .catch(() => setError("Не удалось удалить локальную копию. Повторите."))
          }
        >
          Удалить выбранные файлы с этого устройства
        </button>
      </section>
    </TrialFrame>
  );
}
function TrialFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="trial-page">
      <header className="trial-header">
        <Link to="/" className="trial-brand" aria-label="KHANZAMA — главная">
          <BrandLogo decorative />
          <BrandLogo variant="wordmark" />
        </Link>
        <Link to="/">
          <ArrowLeft size={16} /> На главную
        </Link>
      </header>
      <main>{children}</main>
    </div>
  );
}
function useFileUrl(file?: File) {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : undefined), [file]);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  return url;
}
