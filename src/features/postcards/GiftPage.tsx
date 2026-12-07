import { getPublicRuntimeConfig } from "../../shared/config/env";
import "./gift.css";
import { Crown, ImagePlus } from "lucide-react";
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
import { readPrintPngSize, createPostcardPdf } from "./postcardPrint";
import { savePrintMarker } from "./savePrintMarker";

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
            orders.data?.map((o) => (
              <p key={o.id}>
                <Link state={{ fromGiftCatalog: true }} to={giftLink(params, { order: o.id, product: null })}>
                  {o.name}
                </Link>{" "}
                · {o.product_type?.slice(prefix.length)}
              </p>
            ))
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
  const materials = useGiftMaterials(product?.format ?? null);
  const [file, setFile] = useState<File>();
  const [consent, setConsent] = useState(false);
  const [placement, setPlacement] = useState(defaultQr);
  const [preview, setPreview] = useState("");
  const [readable, setReadable] = useState(false);
  const draftId = useRef<string | null>(order);
  const uploadId = useRef<string | null>(null);
  const [videoNow, setVideoNow] = useState(false);
  const [video, setVideo] = useState<PreparedGiftVideo>();
  const [preparing, setPreparing] = useState(false);
  const [markerSaved, setMarkerSaved] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const pendingUpload = useRef<PendingUpload | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const [pdf, setPdf] = useState("");
  const [width, setWidth] = useState(80);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  const allowInternalNavigation = useBuyerDepartureGuard(
    Boolean((videoNow && video) || busy || preparing),
    busy || preparing,
  );
  const saved = useQuery({
    queryKey: ["gift-marker", account, order],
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
      const res = await fetch(await getMediaRepository().getAssetUrl(data));
      if (!res.ok) throw new Error("Макет недоступен.");
      const raw = await res.blob();
      const dimensions = await readPrintPngSize(raw);
      return { card, blob: raw.type === "image/png" ? raw : raw.slice(0, raw.size, "image/png"), dimensions };
    },
  });
  const code = useQuery({
    queryKey: ["gift-activation", account, order],
    enabled: canManage && !!saved.data?.blob && !saved.data.card.activated_at,
    queryFn: async () => (await getPostcardRepository()).getShopCode(account, saved.data!.card.shop_id ?? account),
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
    if (data?.blob && width >= 50 && width <= 100)
      void createPostcardPdf("milka-gift", [{ publicToken: data.card.public_token, blob: data.blob }], "photo", {
        stickerWidthMm: width,
        giftArtwork: true,
      })
        .then((blob) => {
          if (active) {
            url = URL.createObjectURL(blob);
            setPdf(url);
          }
        })
        .catch(() => {
          if (active) setError("Не удалось подготовить PDF.");
        });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [saved.data, width]);
  async function sendVideo(card: PostcardCard, shopId: string, signal: AbortSignal) {
    if (!video) throw new Error("Выберите ролик.");
    const [{ PostcardBuyerApi }, { readEditToken, createEditToken }, { uploadGiftVideo }] = await Promise.all([
      import("./buyer/postcardBuyerApi"),
      import("./buyer/postcardBuyerAccess"),
      import("./buyer/uploadGiftVideo"),
    ]);
    const session = await getSupabaseBrowserClient()!.auth.getSession();
    const api = new PostcardBuyerApi(getPublicRuntimeConfig(), session.data.session?.access_token);
    let token = readEditToken(card.public_token);
    if (!card.activated_at) {
      const shopCode = code.data ?? (await (await getPostcardRepository()).getShopCode(account, shopId));
      token ??= createEditToken(card.public_token);
      await api.claim(card.public_token, shopCode, token, signal);
    }
    if (!token) throw new Error("Подарок уже активирован. Откройте сохранённую личную ссылку управления.");
    await uploadGiftVideo(
      api,
      card.public_token,
      token,
      "full",
      video,
      video.metadata.sha256 + ":full",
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
        await sendVideo(existing, existing.shop_id ?? account, operation.signal);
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
  const videoPicker = (
    <section className="gift-partner-video gift-recipient" aria-label="Видео для оживления">
      {(videoNow || video) && (
        <div hidden={!videoNow}>
          {!consent && <p>Для выбора видео отметьте согласие.</p>}
          <Suspense fallback={<p role="status">Открываем редактор видео…</p>}>
            <PartnerGiftVideo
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
  const consentField = (
    <div className="gift-permission">
      <label>
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => {
            setConsent(e.target.checked);
            if (!e.target.checked) {
              if (!saved.data?.blob) setPreview("");
              setFile(undefined);
              setReadable(false);
              setVideo(undefined);
              setVideoNow(false);
              setPreparing(false);
            }
          }}
        />
        <span>Подтверждаю право на показ материалов по QR.</span>
      </label>
      <nav aria-label="Документы сервиса" className="gift-document-links">
        <a href={import.meta.env.BASE_URL + "offer.html#materials"} target="_blank" rel="noreferrer">
          Публичная оферта
        </a>
        <Link to="/privacy" target="_blank" rel="noreferrer">
          Конфиденциальность
        </Link>
      </nav>
    </div>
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
              <label>
                Ширина наклейки, мм (50–100)
                <input
                  type="number"
                  min="50"
                  max="100"
                  value={width || ""}
                  onChange={(e) => {
                    setPdf("");
                    setWidth(Number(e.target.value));
                  }}
                />
              </label>
              <p>
                Размер при печати {width} ×{" "}
                {Math.round(((width * saved.data!.dimensions!.height) / saved.data!.dimensions!.width) * 10) / 10} мм.
                Выберите масштаб 100%.
              </p>
              {pdf && (
                <a className="btn btn-primary" href={pdf} target="_blank" rel="noreferrer">
                  Открыть для печати / PDF
                </a>
              )}

              {saved.data.card.ar_item_id && <p>Работа уже учтена в пакете. Добавление видео не меняет остаток.</p>}
              {code.data && !saved.data.card.activated_at && (
                <p>
                  Код для первой загрузки: <strong>{code.data}</strong>. Передайте его покупателю отдельно.
                </p>
              )}
              {code.isError && <button onClick={() => void code.refetch()}>Повторить получение кода</button>}
            </>
          )}
          {saved.data.card.activated_at && !(markerSaved && videoNow) ? (
            <>
              {location.state?.videoAttached && (
                <p role="status">
                  Видео отправлено на обработку. Проверьте предпросмотр и нажмите «Сохранить открытку», чтобы
                  опубликовать подарок.
                </p>
              )}
              <Button
                onClick={() => navigate("/card/" + saved.data!.card.public_token, { state: { fromGiftOrder: order } })}
              >
                {location.state?.videoAttached ? "Проверить видео и опубликовать" : "Открыть подарок"}
              </Button>
            </>
          ) : (
            <>
              {canManage && (code.data || markerSaved) && !videoNow && (
                <div className="gift-next-step">
                  <Button
                    onClick={() => {
                      setError("");
                      setVideoNow(true);
                      window.scrollTo(0, 0);
                    }}
                  >
                    Добавить видео сейчас
                  </Button>
                  <Link to={giftLink(params, { order: null, draft: null, product: null })}>Завершить без видео</Link>
                </div>
              )}
              {canManage && videoNow && consentField}
              {canManage && (code.data || markerSaved) && videoPicker}
              {canManage && videoNow && (
                <>
                  <Button disabled={busy || preparing || !consent || !video} onClick={() => void save()}>
                    {busy ? "Загружаем…" : error ? "Повторить загрузку видео" : "Загрузить видео"}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={busy || preparing || markerSaved}
                    onClick={() => {
                      setError("");
                      setVideoNow(false);
                      window.scrollTo(0, 0);
                    }}
                  >
                    Пропустить
                  </Button>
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
          {product && <GiftMaterialsPanel product={product} />}
          <fieldset className="gift-artwork-inputs" disabled={busy || markerSaved || (!writable && !!order)}>
            <div data-gift-guide="upload" className="gift-upload-controls">
              {consentField}
              <label className="gift-upload">
                <ImagePlus aria-hidden="true" size={26} />
                <strong>Готовое изображение</strong>
                <small>{!consent ? "Сначала отметьте согласие" : file?.name || "JPEG, PNG или WebP"}</small>
                <span>{file ? "Заменить изображение" : "Выбрать изображение"}</span>
                <input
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
              </label>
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
