import {useVideoStudioRoute} from "../postcards/useVideoStudioRoute";
import { lazy as lazyVideoStudio, Suspense as VideoStudioLoader } from "react";
import { Link } from "react-router-dom";
import { getTrialStatus } from "../trial/trialStatus";
import { createTrialPrint } from "../trial/trialPrint";
import { validateTrialFile, type TrialDraft } from "../trial/trialDraft";
import "../trial/TrialStartPage.css";
import { BrandLogo } from "../../shared/ui/BrandLogo";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileVideo2,
  ImagePlus,
  LockKeyhole,
  LoaderCircle,
  Maximize2,
  Plus,
  QrCode,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Timer,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { QRCodeSVG } from "qrcode.react";
import type { ArItem, QrCode as QrCodeRecord } from "../../entities/ar-item/model";
import { AppShell } from "../../app/layout/AppShell";
import { Button, Input } from "../../shared/ui";
import { getArItemRepository } from "../ar-items/arItemRepository";
import { useAuth } from "../auth/authContext";
import { getMediaRepository } from "../media/mediaRepository";
import { markerAccept, matchesMediaPickerKind, prepareMediaFile, videoAccept } from "../media/mediaValidation";
import { resolvePublicBaseUrl } from "../qr/qrDesign";
import {
  clearPendingQuickStart,
  getPendingQuickStart,
  getQuickStartWorkspace,
  savePendingQuickStart,
  type QuickStartWorkspace,
} from "./quickStartRepository";
import { currentTimestamp, formatElapsedTime } from "./quickStartTimer";
import "./QuickStartPage.css";
import { MediaPairEditor } from "../media/MediaPairEditor";
import type { PairEdits } from "../media/mediaEdits";
import { cropImageFile } from "../media/cropImage";

const mediaRepository = getMediaRepository();
const arItemRepository = getArItemRepository();
const MAX_QUICK_AR_PHOTOS = 50;

type QuickMediaPair = {
  edits?: PairEdits;
  id: string;
  markerFile?: File;
  videoFile?: File;
};

type QuickStage =
  "form" | "preparing" | "uploading-marker" | "uploading-video" | "processing" | "publishing" | "done" | "error";

export function QuickStartRoute() {
  const auth = useAuth();
  if (auth.status === "loading") {
    return <CenteredState title="Подготавливаем создание…" text="Проверяем рабочее пространство" />;
  }
  if (!auth.session) {
    return (
      <CenteredState
        title="Войдите, чтобы создать AR-фото"
        text="Создание и готовые QR-коды сохраняются в вашем личном кабинете."
        action={
          <Button onClick={() => window.location.reload()}>
            <RefreshCw size={17} /> Повторить
          </Button>
        }
      />
    );
  }
  return <QuickCreatePage userId={auth.session.user.id} />;
}

export function QuickCreatePage({
  userId,
  trialMode = false,
  initialDraft,
  initialDraftItemId,
  onDraftChange,
  onPublished,
}: {
  userId: string;
  trialMode?: boolean;
  initialDraft?: TrialDraft;
  initialDraftItemId?: string;
  onDraftChange?: (draft: TrialDraft) => Promise<void>;
  onPublished?: () => Promise<void>;
}) {
  const restoredAttempt = useMemo(() => getPendingQuickStart(userId), [userId]);
  const [title, setTitle] = useState(restoredAttempt?.title ?? initialDraft?.title ?? "");
  const [edits, setEdits] = useState<PairEdits>(initialDraft?.edits ?? {});
  const [markerActionTarget, setMarkerActionTarget] = useState<HTMLSpanElement | null>(null);
  const [videoActionTarget, setVideoActionTarget] = useState<HTMLSpanElement | null>(null);
  const [comparisonTarget, setComparisonTarget] = useState<HTMLElement | null>(null);
  const [playback, setPlayback] = useState({
    autoplay: true,
    loopVideo: true,
    audioEnabled: true,
    fallbackEnabled: true,
  });
  const [markerFile, setMarkerFile] = useState<File | undefined>(initialDraft?.markerFile);
  const [videoFile, setVideoFile] = useState<File | undefined>(initialDraft?.videoFile);
  const [additionalPairs, setAdditionalPairs] = useState<QuickMediaPair[]>([]);
  const [stage, setStage] = useState<QuickStage>(restoredAttempt ? "processing" : "form");
  const [, setStageProgress] = useState(0);
  const [itemIds, setItemIds] = useState<string[]>(
    restoredAttempt?.itemIds ?? (restoredAttempt?.itemId ? [restoredAttempt.itemId] : []),
  );
  const itemId = itemIds[0] ?? "";
  const [result, setResult] = useState<QrCodeRecord>();
  const [error, setError] = useState("");
  const [draftSaveError, setDraftSaveError] = useState("");
  const [startedAt, setStartedAt] = useState<number | undefined>(restoredAttempt?.startedAt);
  const [finishedAt, setFinishedAt] = useState<number | undefined>();
  const [pickerVersion, setPickerVersion] = useState(0);
  const requestIds = useRef<string[]>([crypto.randomUUID()]);
  const activeItemIds = useRef<string[]>(
    restoredAttempt?.itemIds ??
      (restoredAttempt?.itemId ? [restoredAttempt.itemId] : initialDraftItemId ? [initialDraftItemId] : []),
  );
  const uploadController = useRef<AbortController | undefined>(undefined);
  const finishingBundleId = useRef("");

  const workspaceQuery = useQuery({
    queryKey: ["quick-start", "workspace", userId],
    queryFn: () => getQuickStartWorkspace(userId),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const itemsQuery = useQuery({
    queryKey: ["quick-start", "items", workspaceQuery.data?.accountId, itemIds],
    queryFn: () => Promise.all(itemIds.map((id) => arItemRepository.getItem(workspaceQuery.data!.accountId, id))),
    enabled: Boolean(workspaceQuery.data?.accountId && itemIds.length),
    refetchInterval: (query) =>
      query.state.data?.every((item) => ["ready", "published", "failed"].includes(item.status)) ? false : 2_500,
  });
  const resultMediaQuery = useQuery({
    queryKey: ["quick-start", "result-media", workspaceQuery.data?.accountId, itemIds],
    enabled: stage === "done" && Boolean(workspaceQuery.data && itemsQuery.data?.length),
    staleTime: 240_000,
    refetchInterval: 300_000,
    queryFn: async () => {
      const workspace = workspaceQuery.data!;
      const assets = await mediaRepository.listAssets(workspace.accountId, workspace.projectId, workspace.groupId);
      return Promise.all(
        itemsQuery.data!.map(async (item) => {
          const marker = assets.find((asset) => asset.id === item.marker_asset_id);
          const video = assets.find((asset) => asset.id === item.video_asset_id);
          return {
            markerUrl: marker ? await mediaRepository.getAssetUrl(marker) : undefined,
            videoUrl: video ? await mediaRepository.getAssetUrl(video) : undefined,
          };
        }),
      );
    },
  });
  const markerPreview = useObjectUrl(markerFile);
  const videoPreview = useObjectUrl(videoFile);
  const itemFailed = itemsQuery.data?.some((item) => item.status === "failed");
  const itemLookupError = itemId ? itemsQuery.error : null;
  const visibleStage: QuickStage = itemFailed || itemLookupError ? "error" : stage;
  const processing = !["form", "done", "error"].includes(visibleStage);
  const mediaPairs = [{ markerFile, videoFile, edits }, ...additionalPairs];
  const canSubmit = Boolean(
    title.trim().length >= 2 &&
    workspaceQuery.data &&
    !processing &&
    mediaPairs.every((pair) => pair.markerFile && pair.videoFile),
  );
  const elapsedSeconds = useElapsedSeconds(startedAt, finishedAt);
  useEffect(() => {
    if (!trialMode || !onDraftChange || stage === "done" || (!markerFile && !videoFile)) return;
    const timer = window.setTimeout(() => {
      void onDraftChange({ title, markerFile, videoFile, edits, ownerUserId: userId })
        .then(() => setDraftSaveError(""))
        .catch(() =>
          setDraftSaveError("Не удалось обновить локальную копию. Не закрывайте страницу до завершения загрузки."),
        );
    }, 300);
    return () => window.clearTimeout(timer);
  }, [trialMode, onDraftChange, stage, title, markerFile, videoFile, edits, userId]);

  function showError(cause: unknown) {
    setStage("error");
    setError(readableError(cause));
  }

  useEffect(
    () => () => {
      uploadController.current?.abort();
    },
    [],
  );

  useEffect(() => {
    const workspace = workspaceQuery.data;
    const items = itemsQuery.data;
    if (!workspace || !items?.length || !itemId || finishingBundleId.current === itemId) return;
    if (!items.every((item) => item.status === "ready" || item.status === "published")) return;

    finishingBundleId.current = itemId;
    void (async () => {
      setStage("publishing");
      try {
        const rootItem = items.find((item) => item.id === itemId);
        const qr =
          rootItem?.status === "published" && items.every((item) => item.status === "published")
            ? await arItemRepository.getQrCode(workspace.accountId, itemId)
            : await arItemRepository.publishBundle(workspace.accountId, itemId, resolvePublicBaseUrl());
        if (!qr) throw new Error("QR-код не создан");
        setFinishedAt(currentTimestamp());
        setResult(qr);
        setStage("done");
        clearPendingQuickStart(userId);
        void onPublished?.().catch(() => undefined);
      } catch (publishError) {
        setStage("error");
        setError(readableError(publishError));
      } finally {
        finishingBundleId.current = "";
      }
    })();
  }, [itemId, itemsQuery.data, userId, workspaceQuery.data, onPublished]);

  const submit = async () => {
    if (!workspaceQuery.data || !canSubmit) return;
    const attemptStartedAt = currentTimestamp();
    setStartedAt(attemptStartedAt);
    setFinishedAt(undefined);
    setError("");
    setStage("preparing");
    setStageProgress(0);
    const controller = new AbortController();
    uploadController.current = controller;
    try {
      // Bootstrap again at the action boundary. The system Quick Start project
      // may have been archived/deleted after this page first loaded; the RPC
      // restores it and prevents uploads from targeting stale group ids.
      const workspace = await getQuickStartWorkspace(userId);
      if (trialMode) {
        const status = await getTrialStatus(workspace.accountId);
        if (!status.eligible || !status.isDemo || status.upgraded)
          throw new Error(
            "Бесплатная деморабота недоступна этому аккаунту. Откройте кабинет для создания по текущему пакету.",
          );
        if (status.itemId && status.itemId !== activeItemIds.current[0])
          throw new Error("Деморабота уже создана. Откройте её в кабинете, чтобы продолжить.");
      }
      const createdItemIds: string[] = [];
      let bundleRootItemId = activeItemIds.current[0];
      for (const [pairIndex, pair] of mediaPairs.entries()) {
        if (!pair.markerFile || !pair.videoFile) throw new Error("Добавьте фото и видео для каждого AR-фото");
        if (trialMode) {
          validateTrialFile(pair.markerFile, "marker");
          validateTrialFile(pair.videoFile, "video");
        }
        const croppedMarker = pair.edits?.markerCrop
          ? await cropImageFile(pair.markerFile, pair.edits.markerCrop)
          : pair.markerFile;
        const preparedMarker = await prepareMediaFile(croppedMarker, "marker");
        const preparedVideo = await prepareMediaFile(pair.videoFile, "video", {
          videoEdits: pair.edits?.video,
          onProgress: (progress) =>
            setStageProgress(Math.round(((pairIndex + progress * 0.35) / mediaPairs.length) * 100)),
        });
        const item = await ensureDraft(workspace, pairIndex, bundleRootItemId);
        bundleRootItemId ??= item.id;

        setStage("uploading-marker");
        const marker = await mediaRepository.upload(
          {
            ...workspace,
            kind: "marker",
            file: preparedMarker.file,
            requestId: crypto.randomUUID(),
          },
          preparedMarker,
          ({ uploadedBytes, totalBytes }) =>
            setStageProgress(
              Math.round(((pairIndex + percent(uploadedBytes, totalBytes) / 100) / mediaPairs.length) * 100),
            ),
          controller.signal,
        );

        setStage("uploading-video");
        const video = await mediaRepository.upload(
          {
            ...workspace,
            kind: "video",
            file: preparedVideo.file,
            requestId: crypto.randomUUID(),
          },
          preparedVideo,
          ({ uploadedBytes, totalBytes }) =>
            setStageProgress(
              Math.round(((pairIndex + percent(uploadedBytes, totalBytes) / 100) / mediaPairs.length) * 100),
            ),
          controller.signal,
        );

        await arItemRepository.prepare(workspace.accountId, item.id, {
          markerAssetId: marker.id,
          videoAssetId: video.id,
          autoplay: playback.autoplay,
          loopVideo: playback.loopVideo,
          markerLostBehavior: "pause_hide",
          audioDefault: playback.audioEnabled ? "user_enabled" : "muted",
          fallbackEnabled: playback.fallbackEnabled,
        });
        createdItemIds.push(item.id);
        try {
          await arItemRepository.overrideMarkerQuality(
            workspace.accountId,
            item.id,
            "Быстрое создание: пользователь запустил автоматическую обработку и подтвердил продолжение с выбранной фотографией",
          );
        } catch (overrideError) {
          const latestItem = await arItemRepository.getItem(workspace.accountId, item.id);
          const overrideSatisfied =
            Boolean(latestItem.marker_quality_overridden_at) ||
            (latestItem.marker_quality_score !== null && latestItem.marker_quality_score >= 60);
          if (!overrideSatisfied) throw overrideError;
        }
      }
      savePendingQuickStart({
        userId,
        ...workspace,
        itemId: createdItemIds[0],
        itemIds: createdItemIds,
        title: title.trim(),
        startedAt: attemptStartedAt,
      });
      setItemIds(createdItemIds);
      setStage("processing");
      setStageProgress(0);
    } catch (submitError) {
      showError(submitError);
    }
  };

  const ensureDraft = async (
    workspace: QuickStartWorkspace,
    pairIndex: number,
    bundleRootItemId?: string,
  ): Promise<ArItem> => {
    if (activeItemIds.current[pairIndex]) {
      return arItemRepository.getItem(workspace.accountId, activeItemIds.current[pairIndex]);
    }
    requestIds.current[pairIndex] ??= crypto.randomUUID();
    const item = await arItemRepository.createDraft(workspace.accountId, {
      projectId: workspace.projectId,
      groupId: workspace.groupId,
      bundleRootItemId: pairIndex ? bundleRootItemId : undefined,
      title: pairIndex ? `${title.trim()} · фото ${pairIndex + 1}` : title.trim(),
      description: "",
      requestId: requestIds.current[pairIndex],
    });
    activeItemIds.current[pairIndex] = item.id;
    return item;
  };

  const retryProcessing = async () => {
    if (!workspaceQuery.data || !itemId) return;
    setError("");
    setStage("processing");
    try {
      const workspace = await getQuickStartWorkspace(userId);
      const failedItemIds = itemsQuery.data?.filter((item) => item.status === "failed").map((item) => item.id) ?? [];
      await Promise.all(
        (failedItemIds.length ? failedItemIds : [itemId]).map((id) => arItemRepository.retry(workspace.accountId, id)),
      );
      await itemsQuery.refetch();
    } catch (retryError) {
      showError(retryError);
    }
  };

  const reset = () => {
    uploadController.current?.abort();
    setTitle("");
    setMarkerFile(undefined);
    setEdits({});
    setVideoFile(undefined);
    setAdditionalPairs([]);
    setStage("form");
    setStageProgress(0);
    setItemIds([]);
    setResult(undefined);
    setError("");
    setStartedAt(undefined);
    setFinishedAt(undefined);
    clearPendingQuickStart(userId);
    if (trialMode) {
      void onDraftChange?.({ title: "", edits: {}, ownerUserId: userId }).catch(() =>
        setDraftSaveError("Не удалось очистить локальную копию. Повторите очистку перед закрытием страницы."),
      );
    }
    setPickerVersion((current) => current + 1);
    requestIds.current = [crypto.randomUUID()];
    activeItemIds.current = [];
  };

  if (workspaceQuery.isPending) {
    return <CenteredState title="Открываем создание…" text="Готовим ваше рабочее пространство" />;
  }
  if (workspaceQuery.error) {
    return (
      <CenteredState
        title="Создание пока недоступно"
        text={readableError(workspaceQuery.error)}
        action={
          <Button onClick={() => void workspaceQuery.refetch()}>
            <RefreshCw size={17} /> Повторить
          </Button>
        }
      />
    );
  }

  if (visibleStage === "done" && result) {
    return (
      <QuickResult
        title={title}
        markerPreview={resultMediaQuery.data?.[0]?.markerUrl ?? (edits.markerCrop ? undefined : markerPreview)}
        videoPreview={resultMediaQuery.data?.[0]?.videoUrl ?? (edits.video ? undefined : videoPreview)}
        preparedPhotos={resultMediaQuery.data?.flatMap((media, index) =>
          media.markerUrl ? [{ url: media.markerUrl, name: `Фото ${index + 1} для печати` }] : [],
        )}
        mediaLoading={resultMediaQuery.isFetching}
        mediaError={
          resultMediaQuery.error ? "Не удалось загрузить готовые файлы. Откройте AR или повторите загрузку." : undefined
        }
        onReloadMedia={() => void resultMediaQuery.refetch()}
        qr={result}
        itemCount={itemIds.length}
        elapsedSeconds={elapsedSeconds}
        onReset={reset}
        trialExpiresAt={trialMode ? (itemsQuery.data?.[0]?.expires_at ?? undefined) : undefined}
        trialMode={trialMode}
      />
    );
  }

  const progressStep = quickProgressStep(visibleStage);
  return (
    <QuickShell
      currentStep={visibleStage === "form" ? 1 : 2}
      eyebrow={visibleStage === "form" ? "Новый AR-момент" : "Обработка запущена"}
      title={
        visibleStage === "form" ? (trialMode ? "Ваше бесплатное AR-фото" : "Новое AR-фото") : "Создаём ваше AR-фото"
      }
      description={
        visibleStage === "form"
          ? trialMode
            ? "Фото и видео сохранены. Проверьте пару и запустите подготовку. Демо действует 72 часа с момента готовности."
            : "Загрузите снимок и видео, настройте пару и опубликуйте."
          : "Можно оставить страницу открытой или вернуться позже — незавершённая работа восстановится автоматически."
      }
    >
      <section className="quick-create-card" aria-label="Создание AR-фото">
        <label className="quick-title-field">
          <span>
            Название <b className="text-rose-700">*</b>
          </span>
          <Input
            aria-label="Название"
            value={title}
            onValueChange={setTitle}
            placeholder="Например, Наш семейный момент"
            maxLength={160}
            disabled={processing || Boolean(itemId)}
          />
        </label>

        <div className="quick-ar-photo-list">
          <section className="quick-ar-photo-block" aria-labelledby="quick-ar-photo-1">
            <header className="quick-ar-photo-heading">
              <div>
                <span id="quick-ar-photo-1">AR-фото 1</span>
                <small>Основное</small>
              </div>
            </header>
            <div className="quick-media-pair">
              <MediaPicker
                key={`marker-${pickerVersion}`}
                kind="marker"
                onActionMount={setMarkerActionTarget}
                file={markerFile}
                previewUrl={markerPreview}
                disabled={processing || Boolean(itemId)}
                onPick={(file) => {
                  setMarkerFile(file);
                  setEdits((current) => ({ ...current, markerCrop: undefined }));
                }}
              />
              <span className="quick-media-link" aria-hidden="true">
                <ArrowRightLeft size={20} />
              </span>
              <MediaPicker
                key={`video-${pickerVersion}`}
                kind="video" artwork={markerPreview}
                onActionMount={setVideoActionTarget}
                file={videoFile}
                previewUrl={videoPreview}
                disabled={processing || Boolean(itemId)}
                onPick={(file) => {
                  setVideoFile(file);
                  setEdits((current) => ({ ...current, video: undefined }));
                }}
              />
            </div>
            <MediaPairEditor
              compact
              actionTargets={{ marker: markerActionTarget, video: videoActionTarget }}
              comparisonTarget={comparisonTarget}
              markerFile={markerFile}
              videoFile={videoFile}
              value={edits}
              onChange={setEdits}
              disabled={processing || Boolean(itemId)}
            />
          </section>

          {additionalPairs.map((pair, index) => (
            <AdditionalArPhotoPair
              key={pair.id}
              index={index + 2}
              pair={pair}
              comparisonTarget={comparisonTarget}
              disabled={processing || Boolean(itemId)}
              onChange={(nextPair) =>
                setAdditionalPairs((current) =>
                  current.map((candidate) => (candidate.id === pair.id ? nextPair : candidate)),
                )
              }
              onRemove={() => setAdditionalPairs((current) => current.filter((candidate) => candidate.id !== pair.id))}
            />
          ))}
        </div>

        {!trialMode && visibleStage === "form" && additionalPairs.length + 1 < MAX_QUICK_AR_PHOTOS ? (
          <button
            className="quick-add-ar-photo"
            type="button"
            disabled={processing || Boolean(itemId)}
            onClick={() => setAdditionalPairs((current) => [...current, { id: crypto.randomUUID() }])}
          >
            <Plus size={18} />
            <span>
              <strong>Добавить ещё AR-фото</strong>
              <small>Ещё одна фотография и своё видео — в том же QR-коде</small>
            </span>
          </button>
        ) : null}

        <details className="quick-playback-settings">
          <summary>
            Дополнительные настройки <span>Автозапуск, звук и повтор</span>
          </summary>
          <div>
            {(
              [
                { key: "autoplay", label: "Автозапуск видео" },
                { key: "loopVideo", label: "Повторять видео" },
                { key: "audioEnabled", label: "Звук после нажатия" },
                { key: "fallbackEnabled", label: "Разрешить обычный просмотр видео" },
              ] as const
            ).map(({ key, label }) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={playback[key]}
                  disabled={processing}
                  onChange={(event) => setPlayback((current) => ({ ...current, [key]: event.target.checked }))}
                />
                {label}
              </label>
            ))}
          </div>
          <section className="quick-comparison-target" ref={setComparisonTarget} />
        </details>
        {startedAt ? <QuickStopwatch elapsedSeconds={elapsedSeconds} running={!finishedAt} /> : null}
        {visibleStage !== "form" && visibleStage !== "error" ? <ProgressStatus step={progressStep} /> : null}
        {visibleStage === "error" ? (
          <div className="quick-error" role="alert">
            <strong>Обработка остановилась</strong>
            <span>
              {error ||
                (itemLookupError ? readableError(itemLookupError) : undefined) ||
                "Нажмите «Повторить обработку» — загружать файлы заново не нужно."}
            </span>
          </div>
        ) : null}

        {draftSaveError ? (
          <p role="alert" className="trial-error">
            {draftSaveError}
          </p>
        ) : null}
        <p className="quick-credit-note">
          {trialMode ? (
            "Одна деморабота бесплатно на 72 часа с логотипом KHANZAMA. После окончания срока QR сохранится."
          ) : (
            <>
              Создание каждого AR-фото расходует одно добавление.{" "}
              {additionalPairs.length
                ? `В этом QR будет ${additionalPairs.length + 1} AR-фото.`
                : "Удаление работы не возвращает добавление."}
            </>
          )}
        </p>
        <div className="quick-form-actions">
          {visibleStage === "error" && itemId ? (
            <Button full onClick={() => void retryProcessing()}>
              <RefreshCw size={18} /> Повторить обработку
            </Button>
          ) : (
            <Button full disabled={!canSubmit} onClick={() => void submit()}>
              {processing ? <LoaderCircle className="animate-spin" size={19} /> : <Sparkles size={19} />}
              {processing ? "Создаём AR…" : "Подготовить и опубликовать"}
            </Button>
          )}
          <Button full variant="quiet" disabled={processing} onClick={reset}>
            Очистить
          </Button>
        </div>
      </section>

      <div className="quick-privacy-note">
        <ShieldCheck size={17} />
        <span>Файлы доступны только вашему аккаунту. Публичная ссылка защищена случайным идентификатором.</span>
      </div>
    </QuickShell>
  );
}

export function AdditionalArPhotoPair({
  index,
  pair,
  comparisonTarget,
  disabled,
  onChange,
  onRemove,
}: {
  index: number;
  pair: QuickMediaPair;
  comparisonTarget?: HTMLElement | null;
  disabled: boolean;
  onChange(pair: QuickMediaPair): void;
  onRemove(): void;
}) {
  const [markerActionTarget, setMarkerActionTarget] = useState<HTMLSpanElement | null>(null);
  const [videoActionTarget, setVideoActionTarget] = useState<HTMLSpanElement | null>(null);
  const markerPreview = useObjectUrl(pair.markerFile);
  const videoPreview = useObjectUrl(pair.videoFile);
  const headingId = useId();
  return (
    <section className="quick-ar-photo-block quick-ar-photo-block-extra" aria-labelledby={headingId}>
      <header className="quick-ar-photo-heading">
        <div>
          <span id={headingId}>AR-фото {index}</span>
          <small>Тот же QR-код</small>
        </div>
        <button type="button" disabled={disabled} onClick={onRemove} aria-label={`Удалить AR-фото ${index}`}>
          <X size={17} /> Удалить
        </button>
      </header>
      <div className="quick-media-pair">
        <MediaPicker
          kind="marker"
          onActionMount={setMarkerActionTarget}
          file={pair.markerFile}
          previewUrl={markerPreview}
          disabled={disabled}
          onPick={(file) => onChange({ ...pair, markerFile: file, edits: { ...pair.edits, markerCrop: undefined } })}
        />
        <span className="quick-media-link" aria-hidden="true">
          <ArrowRightLeft size={20} />
        </span>
        <MediaPicker
          kind="video" artwork={markerPreview} studioId={pair.id}
          onActionMount={setVideoActionTarget}
          file={pair.videoFile}
          previewUrl={videoPreview}
          disabled={disabled}
          onPick={(file) => onChange({ ...pair, videoFile: file, edits: { ...pair.edits, video: undefined } })}
        />
      </div>
      <MediaPairEditor
        compact
        actionTargets={{ marker: markerActionTarget, video: videoActionTarget }}
        comparisonTarget={comparisonTarget}
        markerFile={pair.markerFile}
        videoFile={pair.videoFile}
        value={pair.edits ?? {}}
        onChange={(edits) => onChange({ ...pair, edits })}
        disabled={disabled}
      />
    </section>
  );
}

const VideoStudio = lazyVideoStudio(() => import("../postcards/VideoStudio"));

export function MediaPicker({
  kind,
  onActionMount,
  artwork, studioId,
  file,
  previewUrl,
  disabled,
  onPick,
}: {
  kind: "marker" | "video";
  studioId?: string;
  artwork?: string;
  onActionMount?: (element: HTMLSpanElement | null) => void;
  file?: File;
  previewUrl?: string;
  disabled: boolean;
  onPick(file?: File): void;
}) {
  const marker = kind === "marker";
  const inputId = useId();
  const [studio,setStudio] = useVideoStudioRoute(studioId ?? kind);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pickerError, setPickerError] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);

  const chooseFile = (candidate?: File) => {
    setPickerError("");
    if (!candidate) {
      onPick(undefined);
      return;
    }
    if (!matchesMediaPickerKind(candidate, kind)) {
      setPickerError(marker ? "Выберите файл изображения" : "Выберите видеофайл");
      return;
    }
    onPick(candidate);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    const candidate = Array.from(event.dataTransfer.files).find((droppedFile) =>
      matchesMediaPickerKind(droppedFile, kind),
    );
    if (!candidate) {
      setPickerError(marker ? "Перетащите сюда фотографию" : "Перетащите сюда видеофайл");
      return;
    }
    chooseFile(candidate);
  };

  return (
    <>
      <div
        className={`quick-media-picker ${file ? "quick-media-picker-ready" : ""} ${disabled ? "quick-media-picker-disabled" : ""} ${dragging ? "quick-media-picker-dragging" : ""}`}
        data-testid={`${kind}-media-picker`}
        onDragEnter={(event) => {
          event.preventDefault();
          if (!disabled && event.dataTransfer.types.includes("Files")) setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) event.dataTransfer.dropEffect = "copy";
        }}
        onDrop={handleDrop}
      >
        <span className="quick-media-picker-heading">
          <span>
            <small>{marker ? "Маркер" : "Контент"}</small>
            <strong>{marker ? "Фотография" : "Видео"}</strong>
          </span>
          {file ? (
            <span className="quick-added-badge">
              <Check size={13} /> Добавлено
            </span>
          ) : null}
        </span>

        <span className="quick-media-preview">
          <span className="quick-media-editor-actions" ref={onActionMount} />
          {previewUrl ? (
            <button
              aria-label={`Просмотреть ${marker ? "фотографию" : "видео"} ${file?.name ?? ""}`}
              className="quick-media-open"
              type="button"
              onClick={() => setPreviewOpen(true)}
            >
              {marker ? (
                <img src={previewUrl} alt={`Предпросмотр фотографии ${file?.name ?? ""}`} />
              ) : (
                <video
                  src={previewUrl}
                  muted
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={(event) => {
                    const preview = event.currentTarget;
                    if (Number.isFinite(preview.duration) && preview.duration > 0)
                      preview.currentTime = Math.min(0.01, preview.duration / 2);
                  }}
                  aria-label={`Предпросмотр видео ${file?.name ?? ""}`}
                />
              )}
              <span className="quick-media-view-badge">
                <Maximize2 size={14} /> Просмотреть
              </span>
            </button>
          ) : (
            <button
              className="quick-media-select-surface"
              type="button"
              disabled={disabled}
              aria-label={marker ? "Добавить фотографию" : "Добавить видео"}
              onClick={() => marker ? fileInput.current?.click() : setStudio(true)}
            >
              <span className="quick-media-empty">
                <span className="quick-media-icon">{marker ? <ImagePlus size={29} /> : <FileVideo2 size={29} />}</span>
                <strong>{marker ? "Выберите фотографию" : "Выберите видео"}</strong>
                <span>{marker ? "JPG, PNG или WebP" : "MP4, MOV, AVI и другие видеоформаты"}</span>
              </span>
              <span className="quick-pick-file">
                <Upload size={16} /> {marker ? "Добавить фотографию" : "Добавить видео"}
              </span>
            </button>
          )}

          {file ? (
            <span className="quick-media-file">
              <span>
                <strong>{file.name}</strong>
                <small>{formatBytes(file.size)}</small>
              </span>
              {!marker ? <button className="quick-replace-file" type="button" disabled={disabled} onClick={() => setStudio(true)}>Заменить</button> : <label className="quick-replace-file" htmlFor={disabled ? undefined : inputId}>
                <Upload size={15} /> <span>Заменить</span>
              </label>}
            </span>
          ) : null}
          {dragging ? (
            <span className="quick-media-drop-overlay">
              <Upload size={24} /> Отпустите файл здесь
            </span>
          ) : null}
        </span>

        <span className="quick-media-hint">
          <LockKeyhole size={14} />
          <span>
            {marker ? "Чёткое фото без бликов даст лучший трекинг" : "Звук и цвет сохранятся после обработки"}
          </span>
        </span>
        {!marker && studio && <VideoStudioLoader fallback={<p role="status">Открываем редактор…</p>}><VideoStudio artwork={artwork} onClose={() => setStudio(false)} onUse={file => {setStudio(false); chooseFile(file);}}/></VideoStudioLoader>}
        {pickerError ? (
          <span className="quick-media-picker-error" role="alert">
            {pickerError}
          </span>
        ) : null}
        <input
          ref={fileInput}
          id={inputId}
          aria-label={marker ? "Выбрать фотографию-маркер" : "Выбрать видео"}
          className="sr-only"
          type="file"
          accept={marker ? markerAccept : videoAccept}
          disabled={disabled}
          onChange={(event) => {
            chooseFile(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }}
        />
      </div>
      {previewOpen && previewUrl && file ? (
        <MediaPreviewDialog kind={kind} file={file} previewUrl={previewUrl} onClose={() => setPreviewOpen(false)} />
      ) : null}
    </>
  );
}

function MediaPreviewDialog({
  kind,
  file,
  previewUrl,
  onClose,
}: {
  kind: "marker" | "video";
  file: File;
  previewUrl: string;
  onClose(): void;
}) {
  const titleId = useId();
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [onClose]);

  return createPortal(
    <div className="quick-media-dialog-backdrop" onMouseDown={onClose}>
      <section
        aria-labelledby={titleId}
        aria-modal="true"
        className="quick-media-dialog"
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <small>{kind === "marker" ? "Фотография" : "Видео"}</small>
            <h2 id={titleId}>{file.name}</h2>
          </div>
          <button ref={closeButton} type="button" aria-label="Закрыть предпросмотр" onClick={onClose}>
            <X size={22} />
          </button>
        </header>
        <div className="quick-media-dialog-content">
          {kind === "marker" ? (
            <img src={previewUrl} alt={`Фотография ${file.name}`} />
          ) : (
            <video src={previewUrl} controls playsInline preload="metadata" aria-label={`Видео ${file.name}`} />
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
}

export function ProgressStatus({ step }: { step: 1 | 2 | 3 | 4 }) {
  return (
    <div
      className="quick-progress quick-progress-simple"
      role="status"
      aria-live="polite"
      aria-label={`Этап ${step} из 4`}
    >
      <span className="quick-progress-spinner" aria-hidden="true">
        <LoaderCircle className="animate-spin" size={21} />
      </span>
      <strong>{step}/4</strong>
      <span className="sr-only">Создаём AR-фото, этап {step} из 4</span>
    </div>
  );
}

export function QuickStopwatch({ elapsedSeconds, running }: { elapsedSeconds: number; running: boolean }) {
  return (
    <div className="quick-stopwatch" role="timer" aria-label={`Прошло ${formatElapsedTime(elapsedSeconds)}`}>
      <span>
        <Timer size={18} /> Время создания
      </span>
      <strong>{formatElapsedTime(elapsedSeconds)}</strong>
      <small>{running ? "идёт" : "готово"}</small>
    </div>
  );
}

export function QuickResult({
  title,
  markerPreview,
  videoPreview,
  qr,
  itemCount = 1,
  preparedPhotos,
  mediaLoading,
  mediaError,
  onReloadMedia,
  elapsedSeconds,
  onReset,
  trialMode = false,
  trialExpiresAt,
}: {
  title: string;
  markerPreview?: string;
  videoPreview?: string;
  qr: QrCodeRecord;
  itemCount?: number;
  preparedPhotos?: { url: string; name: string }[];
  mediaLoading?: boolean;
  mediaError?: string;
  onReloadMedia?: () => void;
  elapsedSeconds?: number;
  onReset(): void;
  trialMode?: boolean;
  trialExpiresAt?: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [copied, setCopied] = useState(false);
  const [printError, setPrintError] = useState("");
  const [printing, setPrinting] = useState(false);
  const downloadTrialPhoto = async () => {
    if (!markerPreview || !svgRef.current || printing) return;
    setPrinting(true);
    setPrintError("");
    try {
      const blob = await createTrialPrint(markerPreview, new XMLSerializer().serializeToString(svgRef.current));
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${safeFileName(title)}-demo.png`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setPrintError("Не удалось подготовить демофото. Повторите скачивание.");
    } finally {
      setPrinting(false);
    }
  };
  const downloadQr = () => {
    if (!svgRef.current) return;
    const source = new XMLSerializer().serializeToString(svgRef.current);
    const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${safeFileName(title)}-qr.svg`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const copyUrl = async () => {
    await navigator.clipboard.writeText(qr.public_url);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2_000);
  };
  return (
    <QuickShell
      currentStep={3}
      eyebrow="Готово к просмотру"
      title="Всё готово"
      description={
        itemCount > 1
          ? `${itemCount} AR-фото привязаны к одному QR-коду. Наведите камеру на любое из них.`
          : "Фотография ожила. Скачайте QR-код или сразу откройте AR, чтобы проверить результат."
      }
    >
      <div className="quick-result-grid">
        <section className="quick-result-card quick-result-media" aria-labelledby="quick-result-title">
          <div className="quick-result-card-heading">
            <div>
              <span className="quick-section-label">Ваш AR-момент</span>
              <h2 id="quick-result-title">{title}</h2>
            </div>
            <span className="quick-ready-badge">
              <CheckCircle2 size={16} /> Готово к просмотру
            </span>
          </div>

          <div className="quick-result-previews">
            <figure>
              <figcaption>Маркер</figcaption>
              <div className="quick-result-preview">
                {markerPreview ? (
                  <img src={markerPreview} alt={`Фотография-маркер ${title}`} />
                ) : (
                  <ImagePlus size={34} />
                )}
              </div>
            </figure>
            <figure>
              <figcaption>Видео</figcaption>
              <div className="quick-result-preview">
                {videoPreview ? (
                  <video src={videoPreview} controls playsInline preload="metadata" aria-label={`Видео для ${title}`} />
                ) : (
                  <FileVideo2 size={34} />
                )}
              </div>
            </figure>
          </div>

          {trialMode ? (
            <div className="trial-demo-caption">
              <BrandLogo decorative />
              <span>
                Демо · KHANZAMA
                {trialExpiresAt ? <small> · до {new Date(trialExpiresAt).toLocaleString("ru-RU")}</small> : null}
              </span>
            </div>
          ) : null}
          {mediaLoading ? <p className="media-edit-note">Загружаем готовые файлы…</p> : null}
          {mediaError ? (
            <div role="alert">
              <p>{mediaError}</p>
              <Button variant="quiet" onClick={onReloadMedia}>
                Повторить загрузку файлов
              </Button>
            </div>
          ) : null}
          {!trialMode && preparedPhotos?.length ? (
            <div className="media-edit-actions">
              {preparedPhotos.map((photo) => (
                <a className="media-print-download" key={photo.url} href={photo.url} download>
                  <Download size={17} /> {photo.name}
                </a>
              ))}
            </div>
          ) : null}
          {trialMode ? (
            <Button variant="ghost" disabled={!markerPreview || printing} onClick={() => void downloadTrialPhoto()}>
              <Download size={17} />
              {printing ? "Готовим изображение…" : "Скачать демофото с QR"}
            </Button>
          ) : null}
          {printError ? <p role="alert">{printError}</p> : null}
          <div className="quick-result-instruction">
            <ScanLine size={20} />
            <div>
              <strong>Как проверить</strong>
              <span>Откройте AR на телефоне, разрешите камеру и наведите её на фотографию целиком.</span>
            </div>
          </div>
          {elapsedSeconds !== undefined ? (
            <div className="quick-result-duration">
              <Timer size={18} />
              <span>Подготовлено и опубликовано за</span>
              <strong>{formatElapsedTime(elapsedSeconds)}</strong>
            </div>
          ) : null}
        </section>

        <aside className="quick-result-card quick-qr-card" aria-label="QR-код AR-фото">
          <span className="quick-qr-icon">
            <QrCode size={21} />
          </span>
          <h2>Ваш QR-код</h2>
          <p>Он уже опубликован и ведёт прямо в камеру AR Photo.</p>
          <div className="quick-qr-canvas">
            <QRCodeSVG
              ref={svgRef}
              value={qr.public_url}
              size={320}
              level="H"
              marginSize={4}
              className="h-auto w-full"
              title={`QR: ${title}`}
            />
            <span className="quick-qr-brand" aria-hidden="true">
              <Sparkles size={18} />
            </span>
          </div>

          <div className="quick-public-url">
            <span>{qr.public_url}</span>
            <button aria-label="Копировать публичную ссылку" onClick={() => void copyUrl()} type="button">
              {copied ? <Check size={16} /> : <Copy size={16} />}
            </button>
          </div>
          <span className="quick-copy-status" aria-live="polite">
            {copied ? "Ссылка скопирована" : " "}
          </span>

          <div className="quick-result-actions">
            <Button
              className="quick-open-ar"
              onClick={() => window.open(qr.public_url, "_blank", "noopener,noreferrer")}
            >
              <ExternalLink size={18} /> Открыть AR
            </Button>
            <Button variant="ghost" onClick={downloadQr}>
              <Download size={18} /> Скачать QR
            </Button>
          </div>
        </aside>
      </div>

      {trialMode ? (
        <Link className="btn btn-primary quick-create-more" to="/dashboard">
          Открыть мой кабинет
        </Link>
      ) : (
        <Button className="quick-create-more" variant="quiet" onClick={onReset}>
          <Sparkles size={17} /> Создать ещё
        </Button>
      )}
    </QuickShell>
  );
}

function QuickShell({
  currentStep,
  eyebrow,
  title,
  description,
  children,
}: {
  currentStep: 1 | 2 | 3;
  eyebrow: string;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <AppShell eyebrow={eyebrow} title={title} description={description} compactMobile showDescriptionOnMobile>
      <div className="quick-workspace">
        {currentStep > 1 ? <QuickStepper currentStep={currentStep} /> : null}
        {children}
      </div>
    </AppShell>
  );
}

function QuickHeader() {
  return (
    <header className="quick-header">
      <a className="quick-brand" aria-label="KHANZAMA — на главную" href={`${import.meta.env.BASE_URL}dashboard`}>
        <BrandLogo />
      </a>
      <div className="quick-header-badges">
        <span>
          <ShieldCheck size={15} /> Защищено
        </span>
        <span className="quick-test-badge">Личный кабинет</span>
      </div>
    </header>
  );
}

export function QuickStepper({ currentStep }: { currentStep: 1 | 2 | 3 }) {
  const steps = ["Добавьте файлы", "Создаём AR", "Получите QR"];
  return (
    <nav className="quick-stepper" aria-label="Этапы создания AR-фото">
      <ol>
        {steps.map((label, index) => {
          const number = (index + 1) as 1 | 2 | 3;
          const completed = number < currentStep || currentStep === 3;
          const active = number === currentStep;
          return (
            <li
              aria-current={active ? "step" : undefined}
              className={`${active ? "quick-step-active" : ""} ${completed ? "quick-step-complete" : ""}`}
              key={label}
            >
              <span className="quick-step-number" aria-hidden="true">
                {completed ? <Check size={15} /> : number}
              </span>
              <span>
                <small>Шаг {number}</small>
                <strong>{label}</strong>
              </span>
              {number < 3 ? <i aria-hidden="true" /> : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function CenteredState({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) {
  return (
    <main className="quick-flow quick-centered-flow">
      <QuickHeader />
      <section className="quick-centered-card" role="status">
        <span className="quick-progress-spinner">
          <LoaderCircle className="animate-spin" size={24} />
        </span>
        <h1>{title}</h1>
        <p>{text}</p>
        {action ? <div className="quick-centered-action">{action}</div> : null}
      </section>
    </main>
  );
}

function quickProgressStep(stage: QuickStage): 1 | 2 | 3 | 4 {
  if (stage === "preparing" || stage === "uploading-marker") return 1;
  if (stage === "uploading-video") return 2;
  if (stage === "processing") return 3;
  return 4;
}

function useObjectUrl(file?: File) {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : undefined), [file]);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  return url;
}

function percent(uploaded: number, total: number) {
  return total > 0 ? Math.round((uploaded / total) * 100) : 0;
}

function useElapsedSeconds(startedAt?: number, finishedAt?: number) {
  const [now, setNow] = useState(() => finishedAt ?? startedAt ?? 0);
  useEffect(() => {
    if (!startedAt || finishedAt) return;
    const timer = window.setInterval(() => setNow(currentTimestamp()), 1_000);
    return () => window.clearInterval(timer);
  }, [finishedAt, startedAt]);
  if (!startedAt) return 0;
  return Math.max(0, Math.floor(((finishedAt ?? now) - startedAt) / 1_000));
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function safeFileName(value: string) {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-zа-я0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "") || "ar-photo"
  );
}

function readableError(error: unknown) {
  if (error instanceof DOMException && error.name === "AbortError") return "Загрузка отменена";
  if (error instanceof Error) {
    if (/active project group not found/i.test(error.message)) {
      return "Системный проект был удалён или архивирован. Нажмите «Оживить фото» ещё раз — AR Photo восстановит его автоматически.";
    }
    return error.message;
  }
  return "Не удалось завершить создание AR-фото";
}
