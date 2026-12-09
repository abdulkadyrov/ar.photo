import { placeGiftVideo } from "./buyer/fitGiftViewport";
import { getPublicRuntimeConfig } from "../../shared/config/env";
import "./gift.css";
import { ChevronRight, Gift, Crown, ImagePlus, Upload, SkipForward, Pencil } from "lucide-react";
import { lazy, Suspense, useEffect, useState, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams, useLocation } from "react-router-dom";
import { AppShell } from "../../app/layout/AppShell";
import { Button, Panel } from "../../shared/ui";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { useAuth } from "../auth/authContext";
import { getCatalogRepository } from "../catalog/catalogRepository";
import { getSettingsRepository } from "../settings/settingsRepository";
import { getMediaRepository, MediaRepositoryError } from "../media/mediaRepository";
import { getPostcardRepository } from "./postcardRepository";
import { defaultQr, renderGift } from "./giftArtwork";
import { GiftGuide } from "./GiftGuide";
import { GiftQrEditor } from "./GiftQrEditor";
import { useGiftMaterials, useGiftProducts, type GiftProduct } from "./giftCatalog";
import { giftLink } from "./giftLink";
import { GiftCatalogView, GiftDetailHeader, GiftMaterialsPanel } from "./GiftCatalogView";
import { batchSchema } from "./postcardModel";
import { GiftSheetPrint } from "./GiftSheetPrint";
import { readPrintPngSize, createPostcardPdf } from "./postcardPrint";
import { savePrintMarker } from "./savePrintMarker";

import { GiftFrame } from "./buyer/GiftFrame";
import { defaultGiftViewport } from "./buyer/postcardBuyerApi";
import type { GiftViewport } from "./buyer/postcardBuyerApi";
import type { PreparedGiftVideo } from "./PartnerGiftVideo";
import { useBuyerDepartureGuard } from "./buyer/useBuyerDepartureGuard";
import type { PendingUpload } from "./buyer/uploadGiftVideo";
import type { PostcardCard } from "./postcardModel";
import { postcardVideoMaxBytes } from "./buyer/postcardBuyerMedia";

const PartnerGiftVideo = lazy(() => import("./PartnerGiftVideo"));
const prefix = "Именной подарок · ";
export default function GiftPage() {
  const auth = useAuth();
  const workspace = useQuery({
    queryKey: ["catalog", "workspace", auth.session!.user.id],
    queryFn: () => getCatalogRepository().getWorkspace(auth.session!.user.id),
  });
  return (
    <AppShell title="Именные подарки" hideHeader>
      {workspace.data ? (
        <GiftOrders
          key={workspace.data.accountId}
          account={workspace.data.accountId}
          canManage={auth.mode !== "demo" && ["owner", "manager", "superadmin"].includes(workspace.data.memberRole)}
          writable={
            auth.mode !== "demo" &&
            workspace.data.canWrite &&
            ["owner", "manager", "superadmin"].includes(workspace.data.memberRole)
          }
        />
      ) : (
        <p role="status">
          {workspace.isError ? (
            <>
              Кабинет недоступен. <Button onClick={() => void workspace.refetch()}>Повторить</Button>
            </>
          ) : (
            "Загружаем кабинет…"
          )}
        </p>
      )}
    </AppShell>
  );
}
function GiftOrders({ account, writable, canManage }: { account: string; writable: boolean; canManage: boolean }) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const id = params.get("order");
  const orders = useQuery({
    queryKey: ["gift-orders", account],
    enabled: !id && !params.get("product"),
    queryFn: async () =>
      (await (await getPostcardRepository()).listBatches(account)).filter((b) => b.product_type?.startsWith(prefix)),
  });
  const cache = useQueryClient();
  const balance = useQuery({
    queryKey: ["settings", "entitlements", account],
    queryFn: () => getSettingsRepository().getEntitlements(account),
    enabled: writable,
  });
  const products = useGiftProducts();
  const orderData = useQuery({
    queryKey: ["gift-order", account, id],
    enabled: Boolean(id),
    queryFn: async () => {
      const client = getSupabaseBrowserClient();
      if (client) {
        const { data, error } = await client
          .from("postcard_batches")
          .select("*")
          .eq("account_id", account)
          .eq("id", id!)
          .single();
        if (error) throw error;
        return batchSchema.parse(data);
      }
      const found = (await (await getPostcardRepository()).listBatches(account)).find((batch) => batch.id === id);
      if (!found) throw new Error("Заказ не найден.");
      return found;
    },
  });
  const selected = id
    ? orderData.data?.product_type?.startsWith(prefix) && orderData.data.product_type.slice(prefix.length)
    : params.get("product");
  const product = products.data?.find((p) => p.format === selected);
  const back = giftLink(params, { order: null, product: null, draft: null });
  const detail = Boolean(id || selected);
  const showError = id ? orderData.isError : products.isError;
  const waiting = id ? orderData.isPending : products.isPending;
  return (
    <div className="gift-workspace">
      <div className="gift-wordmark" aria-label="Хан Зама">
        <Crown aria-hidden="true" />
        <span>Хан Зама</span>
      </div>
      {waiting ? (
        <p role="status">Загружаем {id ? "подарок" : "каталог"}…</p>
      ) : showError ? (
        <p role="alert">
          Не удалось открыть {id ? "заказ" : "каталог"}.{" "}
          <Button onClick={() => void (id ? orderData.refetch() : products.refetch())}>Повторить</Button>
        </p>
      ) : detail ? (
        <section className="gift-detail">
          <GiftDetailHeader back={back} />
          {selected && (id || product) ? (
            <GiftEditor
              key={id || selected}
              account={account}
              order={id}
              product={product}
              format={selected}
              writable={writable}
              canManage={canManage}
              limits={{
                maxVideoBytes: Math.min(
                  balance.data?.limits.maxVideoBytes ?? postcardVideoMaxBytes,
                  postcardVideoMaxBytes,
                ),
                maxVideoSeconds: Math.min(balance.data?.limits.videoDurationSeconds ?? 120, 120),
              }}
              onSaved={async (savedId, videoAttached) => {
                const next = giftLink(params, { order: savedId, product: null, draft: null });
                setParams(next.search, { replace: true, state: { ...location.state, videoAttached } });
                await Promise.all([
                  orders.refetch(),
                  cache.invalidateQueries({ queryKey: ["gift-marker", account, savedId] }),
                  cache.invalidateQueries({ queryKey: ["settings", "entitlements", account] }),
                  cache.invalidateQueries({ queryKey: ["ar-items", account] }),
                  cache.invalidateQueries({ queryKey: ["dashboard", "projects", account] }),
                  cache.invalidateQueries({ queryKey: ["catalog"] }),
                ]);
              }}
            />
          ) : (
            <p role="alert">Такого подарка нет в каталоге.</p>
          )}
        </section>
      ) : (
        <GiftCatalogView products={products.data || []} />
      )}
      {balance.data && (
        <p className="gift-balance">
          Остаток пакета:{" "}
          {balance.data.limits.arItems === null
            ? "без ограничений"
            : Math.max(0, balance.data.limits.arItems - balance.data.usage.arItems)}
        </p>
      )}
      {!detail && (
        <Panel className="gift-list">
          <h2>Ваши подарки</h2>
          {orders.isPending && <p role="status">Загружаем подарки…</p>}
          {orders.data?.length === 0 && <p>Здесь появятся сохранённые наклейки.</p>}
          {orders.isError ? (
            <p role="alert">
              Не удалось загрузить список заказов. <Button onClick={() => void orders.refetch()}>Повторить</Button>
            </p>
          ) : (
            <ul className="gift-order-list">
              {orders.data?.map((order) => {
                const format = order.product_type?.slice(prefix.length);
                const cover = products.data?.find((product) => product.format === format)?.cover;
                const title = order.name === `${format} · именной подарок` ? format : order.name;
                return (
                  <li key={order.id}>
                    <Link state={{ fromGiftCatalog: true }} to={giftLink(params, { order: order.id, product: null })}>
                      <span className="gift-order-cover">{cover ? <img src={cover} loading="lazy" alt="" /> : <Gift size={20} />}</span>
                      <span><strong>{title}</strong><small>
                        <time dateTime={order.created_at}>{new Date(order.created_at).toLocaleString("ru-RU", {day:"numeric", month:"short", hour:"2-digit", minute:"2-digit"})}</time>
                        {" · № "}{order.id.slice(0,6).toUpperCase()}
                      </small></span>
                      <ChevronRight size={18} aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}
function GiftEditor({
  account,
  order,
  format,
  product,
  writable,
  canManage,
  onSaved,
  limits,
}: {
  account: string;
  order: string | null;
  format: string;
  product?: GiftProduct;
  writable: boolean;
  canManage: boolean;
  limits: { maxVideoBytes: number; maxVideoSeconds: number };
  onSaved: (id: string, videoAttached: boolean) => Promise<void>;
}) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [request] = useState(() => {
    const draft = params.get("draft");
    return draft && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(draft) ? draft : crypto.randomUUID();
  });
  const materials = useGiftMaterials(order ? null : product?.format ?? null);
  const [file, setFile] = useState<File>();
  const [consent, setConsent] = useState(false);
  const [needsConsent, setNeedsConsent] = useState(false);
  const [viewport, setViewport] = useState<GiftViewport>(defaultGiftViewport);
  const [showPreview, setShowPreview] = useState(false);
  function remindConsent() {
    setNeedsConsent(true);
    document.querySelector<HTMLInputElement>(".gift-permission input")?.focus();
  }
  const [placement, setPlacement] = useState(defaultQr);
  const [preview, setPreview] = useState("");
  const [readable, setReadable] = useState(false);
  const draftId = useRef<string | null>(order);
  const uploadId = useRef<string | null>(null);
  const openVideo = Boolean(order && (location.state?.videoOrder === order || params.get("stage") === "video"));
  const [videoNow, setVideoNow] = useState(openVideo);
  const [video, setVideo] = useState<PreparedGiftVideo>();
  const [preparing, setPreparing] = useState(false);
  const [markerSaved, setMarkerSaved] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const pendingUpload = useRef<PendingUpload | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const [pdf, setPdf] = useState("");
  const [pdfFailed, setPdfFailed] = useState(false);
  const [pdfAttempt, setPdfAttempt] = useState(0);
  const [customWidth, setWidth] = useState<number>();
  const sizeLabel = product?.title.match(/(\d+(?:[.,]\d+)?)\s*[×xх]\s*\d+(?:[.,]\d+)?\s*см/i);
  const catalogWidth = sizeLabel ? Math.round(Number(sizeLabel[1].replace(",", ".")) * 10) : 80;
  const width = customWidth ?? catalogWidth;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  const allowInternalNavigation = useBuyerDepartureGuard(
    Boolean((videoNow && video) || busy || preparing),
    busy || preparing,
  );
  const saved = useQuery({
    queryKey: ["gift-marker", account, order, videoNow ? "preview" : "print"],
    staleTime: 240_000,
    enabled: !!order,
    queryFn: async () => {
      const repo = await getPostcardRepository();
      const [card] = await repo.listCards(account, order!);
      if (!card) throw new Error("Подарок не найден.");
      if (!card.print_marker_asset_id) return { card, blob: null, dimensions: null };
      const client = getSupabaseBrowserClient()!;
      const { data, error } = await client
        .from("media_assets")
        .select("*")
        .eq("id", card.print_marker_asset_id)
        .eq("account_id", account)
        .single();
      if (error) throw error;
      if (videoNow) {
        try {
          const previewResponse = await fetch(await getMediaRepository().getAssetUrl(data,800),{headers:{Accept:"image/webp,image/*"}});
          if (previewResponse.ok && previewResponse.headers.get("content-type")?.startsWith("image/")) {
            return {card, blob:await previewResponse.blob(), dimensions:null};
          }
        } catch { /* The original is available when resizing is unsupported. */ }
      }
      const res = await fetch(await getMediaRepository().getAssetUrl(data));
      if (!res.ok) throw new Error("Макет недоступен.");
      const raw = await res.blob();
      const dimensions = await readPrintPngSize(raw);
      return { card, blob: raw.type === "image/png" ? raw : raw.slice(0, raw.size, "image/png"), dimensions };
    },
  });
  const ownVideo = useQuery({
    queryKey: ["gift-partner-preview", account, order, saved.data?.card.ar_item_id],
    enabled: Boolean(saved.data?.card.activated_at && saved.data.card.ar_item_id),
    queryFn: async () => {
      const client = getSupabaseBrowserClient()!;
      const item = await client
        .from("ar_items")
        .select("video_asset_id,status")
        .eq("account_id", account)
        .eq("id", saved.data!.card.ar_item_id!)
        .single();
      if (item.error) throw item.error;
      if (!item.data.video_asset_id) return { url: null, status: item.data.status };
      const asset = await client
        .from("media_assets")
        .select("*")
        .eq("account_id", account)
        .eq("id", item.data.video_asset_id)
        .maybeSingle();
      if (asset.error) throw asset.error;
      return { status: item.data.status, url: asset.data ? await getMediaRepository().getAssetUrl(asset.data) : null };
    },
    staleTime: 60000,
    refetchInterval: (query) => (query.state.data?.status === "processing" ? 8000 : false),
  });
  useEffect(() => {
    let active = true,
      url = "";
    const task = Promise.resolve(saved.data?.blob || file);
    task
      ?.then((blob) => {
        if (active && blob) {
          url = URL.createObjectURL(blob);
          setPreview(url);
        }
      })
      .catch(() => {
        if (active) setError("Не удалось открыть изображение. Выберите JPEG или PNG.");
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, saved.data]);
  useEffect(() => {
    let active = true,
      url = "";
    const data = saved.data;
    if (!videoNow && data?.blob && data.dimensions && width >= 10 && width <= 600)
      void createPostcardPdf("milka-gift", [{ publicToken: data.card.public_token, blob: data.blob }], "photo", {
        stickerWidthMm: width,
        giftArtwork: true,
      })
        .then((blob) => {
          if (active) {
            url = URL.createObjectURL(blob);
            setPdfFailed(false);
            setPdf(url);
          }
        })
        .catch(() => {
          if (active) setPdfFailed(true);
        });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [saved.data, width, videoNow, pdfAttempt]);
  async function sendVideo(card: PostcardCard, signal: AbortSignal) {
    if (!video) throw new Error("Выберите ролик.");
    const [{ PostcardBuyerApi }, { readEditToken, createEditToken }, { uploadGiftVideo }] = await Promise.all([
      import("./buyer/postcardBuyerApi"),
      import("./buyer/postcardBuyerAccess"),
      import("./buyer/uploadGiftVideo"),
    ]);
    const session = await getSupabaseBrowserClient()!.auth.getSession();
    const api = new PostcardBuyerApi(getPublicRuntimeConfig(), session.data.session?.access_token);
    const placed = await placeGiftVideo(video, viewport, preview, limits, signal);
    let token = readEditToken(card.public_token);
    if (!card.activated_at) {
      token ??= createEditToken(card.public_token);
      await api.claim(card.public_token, "", token, signal);
    }
    if (!token) throw new Error("Подарок уже активирован. Откройте сохранённую личную ссылку управления.");
    await uploadGiftVideo(
      api,
      card.public_token,
      token,
      "full",
      placed,
      JSON.stringify([placed.metadata.sha256, "full", viewport]),
      pendingUpload,
      signal,
      setUploadProgress,
    );
  }
  async function save() {
    const existing = saved.data?.blob && saved.data.card;
    if (
      !canManage ||
      (!existing && (!writable || !file)) ||
      !consent ||
      lock.current ||
      preparing ||
      (videoNow && !video)
    )
      return;
    const operation = new AbortController();
    controller.current = operation;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (existing && order) {
        setMarkerSaved(true);
        await sendVideo(existing, operation.signal);
        await allowInternalNavigation(() => onSaved(order, true));
        setMarkerSaved(false);
        setVideoNow(false);
        setVideo(undefined);
        return;
      }
      if (!order && params.get("draft") !== request)
        allowInternalNavigation(() =>
          setParams(giftLink(params, { draft: request }).search, {
            replace: true,
            preventScrollReset: true,
            state: location.state,
          }),
        );
      const repo = await getPostcardRepository();
      const shop = await repo.createShop(account, { name: "Именные подарки", address: "" }, account);
      const id =
        draftId.current ??
        (
          await repo.createBatch(
            account,
            {
              name: format + " · именной подарок",
              quantity: 1,
              templateCode: "milka-gift",
              productType: prefix + format,
            },
            request,
          )
        ).id;
      draftId.current = id;
      const [card] = await repo.listCards(account, id);
      if (!card) throw new Error("Не удалось получить QR-код заказа. Повторите сохранение.");
      if (!card.shop_id)
        await repo.moveCards(account, { kind: "assign", shopId: shop.id, cardIds: [card.id] }, card.id);
      if (!card.print_marker_asset_id) {
        const { data, error } = await getSupabaseBrowserClient()!.rpc("postcard_prepare_batch", {
          p_account_id: account,
          p_batch_id: id,
        });
        if (error || !data?.group_id || !data.project_id)
          throw new Error("Не удалось подготовить заказ. Проверьте лимиты пакета.");
        await savePrintMarker(
          account,
          data.project_id,
          data.group_id,
          card,
          await renderGift(file!, placement, card.public_token),
          operation.signal,
          undefined,
          (uploadId.current ??= crypto.randomUUID()),
        );
      }
      setMarkerSaved(true);

      if (order) await saved.refetch();
      operation.signal.throwIfAborted();
      await allowInternalNavigation(() => onSaved(id, videoNow));
    } catch (e) {
      if (e instanceof MediaRepositoryError && e.code === "expired") uploadId.current = null;
      setError(e instanceof Error ? e.message : "Не удалось сохранить заказ. Повторите попытку.");
    } finally {
      controller.current = null;
      lock.current = false;
      setBusy(false);
      setUploadProgress(null);
    }
  }
  if (order && saved.isPending) return <p role="status">Открываем заказ…</p>;
  if (order && saved.isError)
    return (
      <p role="alert">
        Не удалось открыть заказ. <button onClick={() => void saved.refetch()}>Повторить</button>
      </p>
    );
  const ready = saved.data?.blob;
  const consentField = (
    <div className="gift-permission">
      <label>
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => {
            setNeedsConsent(false);
            setConsent(e.target.checked);

          }}
        />
        <span>Подтверждаю право на показ материалов по QR.</span>
      </label>
      <details>
        <summary>Условия показа</summary>
        <nav aria-label="Документы сервиса" className="gift-document-links">
          <a href={import.meta.env.BASE_URL + "offer.html#materials"} target="_blank" rel="noreferrer">
            Публичная оферта
          </a>
          <Link to="/privacy" target="_blank" rel="noreferrer">
            Конфиденциальность
          </Link>
        </nav>
      </details>
      {needsConsent && <small role="alert">Чтобы выбрать файл, подтвердите право на показ.</small>}
    </div>
  );
  const videoPicker = (
    <section className="gift-partner-video gift-recipient" aria-label="Видео для оживления">
      {(videoNow || video) && (
        <div hidden={!videoNow}>
          <Suspense fallback={<p role="status">Открываем редактор видео…</p>}>
            <PartnerGiftVideo
              actions={<>
                <button type="button" aria-label={error ? "Повторить загрузку видео" : "Загрузить видео"} disabled={busy || preparing || !consent || !video} onClick={() => void save()}><Upload size={18}/>{busy ? "Отправка…" : error ? "Повторить" : "Загрузить"}</button>
                <button type="button" disabled={busy || preparing || markerSaved} onClick={() => {setError(""); setVideoNow(false); window.scrollTo(0,0);}}><SkipForward size={18}/>Пропустить</button>
              </>}
              initialCatalog
              permission={consentField}
              format={format} widthMm={width}
                      artwork={preview}
              viewport={viewport}
              onViewport={setViewport}
              consent={consent}
              disabled={busy}
              limits={limits}
              onPreparing={setPreparing}
              onPrepared={setVideo}
            />
          </Suspense>
        </div>
      )}
    </section>
  );
  return (
    <Panel className="gift-editor">
      <h1>{videoNow ? "Видео подарка" : "Наклейка " + format}</h1>
      <ol className="gift-stepper" aria-label="Этапы оформления">
        <li aria-current={!videoNow ? "step" : undefined}>
          <span>{ready ? "✓" : "1"}</span>Печать
        </li>
        <li aria-current={videoNow ? "step" : undefined}>
          <span>2</span>Видео
        </li>
      </ol>
      {!ready && <GiftGuide stage="print" />}
      {ready && !videoNow && <h2>Готовая наклейка</h2>}
      {ready && !videoNow && preview && (
        <img
          src={preview}
          className="gift-print-result"
          width="320"
          style={{ maxWidth: "100%", height: "auto" }}
          alt="Готовая наклейка с QR-кодом для оживления"
        />
      )}
      {ready && saved.data ? (
        <>
          {!videoNow && (
            <>
              <details className="gift-print-size">
                <summary>Размер для печати · {width || "—"} мм</summary>
                <label>
                  Ширина наклейки на бумаге, мм
                  <input
                    type="number"
                    min="10"
                    max="600"
                    value={width || ""}
                    onChange={(e) => {
                      setPdf("");
                      setPdfFailed(false);
                      setWidth(Number(e.target.value));
                    }}
                  />
                </label>
                <p>
                  Размер при печати {width} ×{" "}
                  {Math.round(((width * saved.data!.dimensions!.height) / saved.data!.dimensions!.width) * 10) / 10} мм.
                  Выберите масштаб 100%.
                </p>
              </details>
              {pdfFailed && (
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => {
                    setPdfFailed(false);
                    setPdfAttempt((previous) => previous + 1);
                  }}
                >
                  Повторить подготовку PDF
                </button>
              )}
              {pdf && !pdfFailed && (
                <a className="btn btn-primary" href={pdf} target="_blank" rel="noreferrer">
                  Открыть для печати / PDF
                </a>
              )}

              {saved.data.blob && saved.data.dimensions && preview && (
                <GiftSheetPrint key={saved.data.card.public_token} blob={saved.data.blob} image={preview}
                  token={saved.data.card.public_token} initialWidth={width} dimensions={saved.data.dimensions} />
              )}

              {ownVideo.data?.url && preview && (
                <>
                  <Button variant="ghost" onClick={() => setShowPreview((value) => !value)}>
                    {showPreview ? "Закрыть предпросмотр" : "Предпросмотр подарка"}
                  </Button>
                  {showPreview && (
                    <GiftFrame
                      format={format} widthMm={width}
                      artwork={preview}
                      source={ownVideo.data.url}
                      viewport={
                        (saved.data.card.video_viewport as GiftViewport | null) ?? { x: 0, y: 0, width: 1, height: 1 }
                      }
                    />
                  )}
                </>
              )}
              {ownVideo.isError && (
                <button onClick={() => void ownVideo.refetch()}>Повторить загрузку предпросмотра</button>
              )}
            </>
          )}
          {saved.data.card.activated_at && !(markerSaved && videoNow) ? (
            <>
              {ownVideo.data?.status === "processing" && <p role="status">Видео на обработке.</p>}
              {ownVideo.data?.url ? (
                <Button
                  onClick={() =>
                    navigate("/card/" + saved.data!.card.public_token, { state: { fromGiftOrder: order } })
                  }
                >
                  {location.state?.videoAttached && ownVideo.data?.status !== "published"
                    ? "Проверить видео и опубликовать"
                    : "Открыть подарок"}
                </Button>
              ) : ownVideo.data ? (
                <p>Подарок закреплён за получателем.</p>
              ) : null}
            </>
          ) : (
            <>
              {canManage && !videoNow && (
                <div className="gift-next-step">
                  <Button
                    onClick={() => {
                      setError("");
                      setPdf("");
                      setPdfFailed(false);
                      setVideoNow(true);
                      requestAnimationFrame(() => document.querySelector(".gift-partner-video")?.scrollIntoView({block:"start"}));
                    }}
                  >
                    Добавить видео сейчас
                  </Button>
                  <Link to={giftLink(params, { order: null, draft: null, product: null })}>Завершить без видео</Link>
                </div>
              )}

              {canManage && videoPicker}
              {canManage && videoNow && (
                <>
                  <p className="gift-later">Видео можно добавить позже по QR.</p>
                  {uploadProgress !== null && <p role="status">Загружаем видео: {uploadProgress}%</p>}
                </>
              )}
            </>
          )}
        </>
      ) : (
        <div className="gift-order-fields">
          <fieldset className="gift-artwork-inputs" disabled={busy || markerSaved || (!writable && !!order)}>
            <div className="gift-artboard" data-gift-guide="placement">
              {(!file || !preview) && product && (
                <img
                  className="gift-artboard-example"
                  src={materials.data?.reference ?? product.cover}
                  alt={"Референс наклейки " + format}
                />
              )}
              {file && preview && (
                <GiftQrEditor
                  url={preview}
                  qr={placement}
                  onChange={(next) => {
                    uploadId.current = null;
                    setPlacement(next);
                  }}
                  onLoad={() => setReadable(true)}
                  onError={(message) => {
                    setReadable(false);
                    setError(message);
                  }}
                />
              )}
            </div>
          </fieldset>
          {product && (
            <GiftMaterialsPanel
              product={product}
              onUpload={() => (consent ? document.getElementById("gift-image-file")?.click() : remindConsent())}
            />
          )}
          <fieldset className="gift-artwork-inputs" disabled={busy || markerSaved || (!writable && !!order)}>
            <div data-gift-guide="upload" className="gift-upload-controls">
              {consentField}
              <button
                type="button"
                className={file ? "gift-upload-done" : "gift-upload"}
                data-locked={!consent}
                onClick={() => (consent ? document.getElementById("gift-image-file")?.click() : remindConsent())}
              >
                {file ? <><img src={preview || undefined} alt="" hidden={!preview}/><strong>{file.name}</strong><span><Pencil size={15}/>Заменить</span></> : <><ImagePlus aria-hidden="true" size={26} />
                <strong>Готовое изображение</strong>
                <small>JPEG, PNG или WebP</small>
                <span>Выбрать изображение</span></>}
              </button>
              <input
                hidden
                aria-label="Файл наклейки"
                id="gift-image-file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={!consent}
                onChange={(e) => {
                  setError("");
                  setPreview("");
                  const selected = e.target.files?.[0];
                  e.target.value = "";
                  uploadId.current = null;
                  setReadable(false);
                  setPlacement(defaultQr);
                  if (selected && !["image/jpeg", "image/png", "image/webp"].includes(selected.type)) {
                    setError("Выберите изображение JPEG, PNG или WebP.");
                    setFile(undefined);
                  } else setFile(selected);
                }}
              />
            </div>
          </fieldset>
          <p className="gift-cost">Сохранение наклейки — 1 работа из пакета.</p>
          <Button
            data-gift-guide="save"
            disabled={
              busy || !writable || !preview || !file || !readable || !consent || preparing || (videoNow && !video)
            }
            onClick={() => void save()}
          >
            {busy ? "Сохраняем…" : "Сохранить наклейку с QR"}
          </Button>
        </div>
      )}
      {!writable && !ready && <p>Для сохранения нужен рабочий кабинет с правом записи.</p>}
      {error && <p role="alert">{error}</p>}
    </Panel>
  );
}
