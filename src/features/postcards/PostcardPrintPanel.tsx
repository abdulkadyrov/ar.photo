import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import PostcardPrintReview, { type PostcardReview } from "./PostcardPrintReview";
import { Download, Printer } from "lucide-react";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { Button, Input, Panel } from "../../shared/ui";
import type { PreparedMedia } from "../../entities/media/model";
import { getMediaRepository } from "../media/mediaRepository";
import type { PostcardBatch, PostcardCard, PostcardShop } from "./postcardModel";
import { getPostcardRepository } from "./postcardRepository";

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
function showPrint(blob: Blob, preview: Window | null, name: string) {
  if (!preview) {
    saveBlob(blob, name);
    return;
  }
  const url = URL.createObjectURL(blob);
  preview.opener = null;
  preview.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 300_000);
}

export default function PostcardPrintPanel({
  accountId,
  batch,
  cards,
  shop,
  canManage,
  demo,
  onUpdated,
}: {
  accountId: string;
  batch: PostcardBatch;
  cards: PostcardCard[];
  shop?: PostcardShop;
  canManage: boolean;
  demo: boolean;
  onUpdated: () => Promise<unknown>;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [review, setReview] = useState<PostcardReview | null>(null);
  useEffect(
    () => () => {
      if (review) for (const card of review.cards) URL.revokeObjectURL(card.url);
    },
    [review],
  );
  const [start, setStart] = useState("1");
  const [count, setCount] = useState(String(Math.min(cards.length, 10)));
  const [pending, setPending] = useState(false);
  const [canCancel, setCanCancel] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [archive, setArchive] = useState<{ url: string; name: string; selection: string } | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const selected = cards.filter((card) => card.ordinal >= Number(start)).slice(0, Number(count));
  const [acceptedTarget, setAcceptedTarget] = useState<string | null>(null);
  const [portrait, setPortrait] = useState<File>();
  const [background, setBackground] = useState<File>();
  const [rendered, setRendered] = useState<{ url: string; target: string; portrait: File; background?: File }>();
  const target = selected.length === 1 && !selected[0].print_marker_asset_id ? selected[0].public_token : null;
  const preview =
    rendered && rendered.target === target && rendered.portrait === portrait && rendered.background === background
      ? rendered.url
      : "";
  useEffect(() => {
    if (!target || !portrait) return;
    let active = true;
    let url = "";
    void import("./postcardPrint")
      .then((printing) => printing.renderPostcard(batch.template_code, target, { portrait, background }))
      .then((blob) => {
        if (active) {
          url = URL.createObjectURL(blob);
          setRendered({ url, target, portrait, background });
        }
      })
      .catch(() => {
        if (active) setError("Не удалось открыть фотографию или шаблон. Выберите JPEG или PNG.");
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [target, portrait, background, batch.template_code]);
  const selection = JSON.stringify([
    accountId,
    batch.id,
    batch.template_code,
    start,
    count,
    selected.map((card) => card.id),
  ]);
  const readyArchive = archive?.selection === selection ? archive : null;
  useEffect(
    () => () => {
      if (archive) URL.revokeObjectURL(archive.url);
    },
    [archive],
  );
  const valid =
    Number.isInteger(Number(start)) &&
    Number(start) >= 1 &&
    Number.isInteger(Number(count)) &&
    Number(count) >= 1 &&
    Number(count) <= 20 &&
    selected.length === Number(count) &&
    (!portrait || Boolean(target && acceptedTarget === target && preview));
  const exportCards = async (format: "zip" | "photo" | "a4", trigger?: HTMLElement) => {
    const originFocus = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const originScroll = window.scrollY;
    setPending(true);
    setCanCancel(true);
    setError("");
    controller.current = new AbortController();
    try {
      if (demo)
        throw new Error("Рабочие QR выпускаются в подключённом кабинете. Демо не сохраняет открытки на сервере.");
      const client = getSupabaseBrowserClient();
      if (!client) throw new Error("Сервер недоступен.");
      const { data: preparedBatch, error: batchError } = await client.rpc("postcard_prepare_batch", {
        p_account_id: accountId,
        p_batch_id: batch.id,
      });
      if (batchError || !preparedBatch?.project_id || !preparedBatch.group_id)
        throw new Error("Не удалось подготовить тираж. Проверьте права и доступные проекты/группы в пакете.");
      const printing = await import("./postcardPrint");
      const canonical: Array<{ publicToken: string; ordinal: number; blob: Blob }> = [];
      for (const [index, card] of selected.entries()) {
        if (controller.current.signal.aborted) throw new DOMException("Aborted", "AbortError");
        setProgress(`Готовим открытку ${index + 1} из ${selected.length}`);
        let assetId = card.print_marker_asset_id;
        let blob: Blob;
        if (assetId) {
          const asset = await client
            .from("media_assets")
            .select("*")
            .eq("id", assetId)
            .eq("account_id", accountId)
            .is("deleted_at", null)
            .single();
          if (asset.error || !asset.data)
            throw new Error("Печатное изображение недоступно. Обновите тираж и повторите.");
          const signed = await getMediaRepository().getAssetUrl(asset.data);
          const response = await fetch(signed, { signal: controller.current.signal });
          if (!response.ok) throw new Error("Не удалось скачать сохранённую открытку.");
          blob = await response.blob();
        } else {
          blob = await printing.renderPostcard(
            batch.template_code,
            card.public_token,
            portrait ? { portrait, background } : undefined,
          );
          const file = new File([blob], `postcard-${card.public_token}.png`, { type: "image/png" });
          const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
          const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
          const prepared: PreparedMedia = {
            file,
            kind: "marker",
            sha256,
            metadata: {
              width: 1200,
              height: 1800,
              exifStripped: true,
              optimization: {
                strategy: "adaptive-image",
                originalWidth: 1200,
                originalHeight: 1800,
                originalBytes: file.size,
                uploadBytes: file.size,
                savedBytes: 0,
                reductionPercent: 0,
                optimized: false,
              },
            },
          };
          const asset = await getMediaRepository().upload(
            {
              accountId,
              projectId: preparedBatch.project_id,
              groupId: preparedBatch.group_id,
              kind: "marker",
              file,
              requestId: card.id,
            },
            prepared,
            ({ uploadedBytes, totalBytes }) =>
              setProgress(
                `Сохраняем открытку ${index + 1} из ${selected.length}: ${Math.round((uploadedBytes / totalBytes) * 100)}%`,
              ),
            controller.current.signal,
          );
          assetId = asset.id;
          const attached = await client.rpc("postcard_attach_print_marker", {
            p_account_id: accountId,
            p_card_id: card.id,
            p_asset_id: assetId,
          });
          if (attached.error)
            throw new Error("Не удалось закрепить печатное изображение за открыткой. Обновите список и повторите.");
        }
        canonical.push({ publicToken: card.public_token, ordinal: card.ordinal, blob });
      }
      controller.current.signal.throwIfAborted();
      setProgress(format === "zip" ? "Собираем файл…" : "Открываем проверку печати…");
      if (format === "zip") {
        const blob = await printing.createPostcardZip(batch.template_code, canonical);
        if (controller.current.signal.aborted) throw new DOMException("Aborted", "AbortError");
        const url = URL.createObjectURL(blob);
        const name = `postcards-${batch.id}-${start}.zip`;
        setArchive({ url, name, selection });
        // Automatic saving can be blocked after asynchronous preparation. Keep a real
        // download link alive so a fresh user click can always retry the ready file.
        const link = document.createElement("a");
        link.href = url;
        link.download = name;
        document.body.append(link);
        link.click();
        link.remove();
      } else {
        const id = crypto.randomUUID();
        setReview({
          id,
          selection,
          cards: canonical.map((card) => ({ ...card, url: URL.createObjectURL(card.blob) })),
          pageSize: format,
          originFocus,
          originScroll,
        });
        navigate(
          { pathname: location.pathname, search: location.search, hash: location.hash },
          { state: { ...location.state, postcardPrintReview: id } },
        );
      }
      setProgress(format === "zip" ? "Архив готов. Если скачивание не началось, нажмите «Скачать готовый ZIP»." : "");
      await onUpdated();
    } catch (e) {
      setError(
        e instanceof Error && e.name !== "AbortError"
          ? e.message
          : "Подготовка остановлена. Уже сохранённые открытки останутся в тираже — можно продолжить.",
      );
      await onUpdated();
    } finally {
      setPending(false);
      setCanCancel(false);
      controller.current = null;
    }
  };
  const inserts = async () => {
    if (!shop) return;
    const preview = window.open("about:blank", "_blank");
    setPending(true);
    setError("");
    try {
      const code = await (await getPostcardRepository()).getShopCode(accountId, shop.id);
      const { createShopActivationInsertHtml } = await import("./postcardPrint");
      showPrint(
        createShopActivationInsertHtml(shop.name, code, Number(count)),
        preview,
        `activation-inserts-${shop.id}.html`,
      );
    } catch {
      preview?.close();
      setError("Не удалось подготовить вкладыши магазина. Повторите попытку.");
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      <Panel className="postcards-print-panel">
        <h2>Печать открыток и наклеек на шоколад</h2>
        <fieldset disabled={pending || !canManage} className="postcards-print-options">
          <label>
            Начать с номера
            <Input
              type="number"
              min={1}
              max={cards.length}
              value={start}
              onValueChange={(value) => {
                setStart(value);
                setAcceptedTarget(null);
                setPortrait(undefined);
                setBackground(undefined);
                setArchive(null);
                setReview(null);
                setProgress("");
              }}
            />
          </label>
          <label>
            Количество для печати (1–20)
            <Input
              type="number"
              min={1}
              max={20}
              value={count}
              onValueChange={(value) => {
                setCount(value);
                setAcceptedTarget(null);
                setPortrait(undefined);
                setBackground(undefined);
                setArchive(null);
                setReview(null);
                setProgress("");
              }}
            />
          </label>
          {target && (
            <label>
              <input
                type="checkbox"
                checked={acceptedTarget === target}
                onChange={(e) => {
                  setAcceptedTarget(e.target.checked ? target : null);
                  setPortrait(undefined);
                  setBackground(undefined);
                }}
              />{" "}
              Подтверждаю право добавить материалы в эту открытку. Получатель сможет открыть работу по QR-коду и
              передать ссылку. Если в кадре другие люди, у меня есть необходимые разрешения на такой показ.
            </label>
          )}
          {target && (
            <label>
              Фото для наклейки
              <input
                type="file"
                disabled={acceptedTarget !== target}
                accept="image/png,image/jpeg"
                onChange={(event) => {
                  setRendered(undefined);
                  setPortrait(event.target.files?.[0]);
                }}
              />
            </label>
          )}
          {portrait && target && (
            <label>
              Свой фон наклейки (по желанию)
              <input
                type="file"
                disabled={acceptedTarget !== target}
                accept="image/png,image/jpeg"
                onChange={(event) => {
                  setRendered(undefined);
                  setBackground(event.target.files?.[0]);
                }}
              />
            </label>
          )}
          {preview && target && <img src={preview} width="160" alt="Предпросмотр наклейки с фото и QR" />}
          {portrait && (
            <button
              type="button"
              onClick={() => {
                setPortrait(undefined);
                setBackground(undefined);
              }}
            >
              Сбросить оформление
            </button>
          )}
          <p>
            Для персональной наклейки выберите один ещё не выпущенный экземпляр. Фото и QR сохранятся для повторной
            печати.
          </p>
          <div className="postcards-actions">
            <Button
              icon={<Printer size={17} />}
              disabled={!valid || demo}
              onClick={(event) => void exportCards("photo", event.currentTarget)}
            >
              Печать / PDF
            </Button>
            {readyArchive && !pending && canManage && valid ? (
              <a className="btn btn-ghost" href={readyArchive.url} download={readyArchive.name}>
                <Download size={17} aria-hidden="true" />
                Скачать готовый ZIP
              </a>
            ) : (
              <Button
                variant="ghost"
                icon={<Download size={17} />}
                disabled={!valid || demo}
                onClick={() => void exportCards("zip")}
              >
                {pending && canCancel ? "Готовим файл…" : "Скачать PNG в ZIP"}
              </Button>
            )}
            <Button
              variant="ghost"
              disabled={!valid || demo}
              onClick={(event) => void exportCards("a4", event.currentTarget)}
            >
              Печать на A4
            </Button>
          </div>
          <Button variant="quiet" disabled={!shop || !valid || demo} onClick={() => void inserts()}>
            Вкладыши с кодом магазина
          </Button>
        </fieldset>
        {pending && canCancel && (
          <Button variant="quiet" onClick={() => controller.current?.abort()}>
            Остановить подготовку
          </Button>
        )}
        {progress && (
          <p role="status" className="postcards-muted">
            {progress}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {demo && <p className="postcards-muted">Выпуск рабочих QR доступен в подключённом кабинете.</p>}
      </Panel>
      {review && (
        <PostcardPrintReview
          key={review.id}
          review={review}
          open={review.selection === selection && location.state?.postcardPrintReview === review.id}
          templateCode={batch.template_code}
          batchId={batch.id}
          batchName={batch.name}
          onClose={() => {
            if (location.state?.postcardPrintReview === review.id) navigate(-1);
          }}
        />
      )}
    </>
  );
}
