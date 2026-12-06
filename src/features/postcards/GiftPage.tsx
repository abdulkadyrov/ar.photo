import { ConsentDetails } from "../../shared/ui/ConsentDetails";
import "./gift.css";
import { ImagePlus } from "lucide-react";
import { useEffect, useState, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AppShell } from "../../app/layout/AppShell";
import { Button, Panel } from "../../shared/ui";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { useAuth } from "../auth/authContext";
import { getCatalogRepository } from "../catalog/catalogRepository";
import { getSettingsRepository } from "../settings/settingsRepository";
import { getMediaRepository } from "../media/mediaRepository";
import { getPostcardRepository } from "./postcardRepository";
import { giftStyles, renderGift, type GiftStyle } from "./giftArtwork";
import { createPostcardPdf } from "./postcardPrint";
import { savePrintMarker } from "./savePrintMarker";

const thumbnail: Record<GiftStyle, string> = {
  Kinder: "kinder",
  "Coca-Cola": "cola",
  Алёнка: "alenka",
  "Готовый макет": "custom",
};
const prefix = "Именной подарок · ";
export default function GiftPage() {
  const auth = useAuth();
  const workspace = useQuery({
    queryKey: ["catalog", "workspace", auth.session!.user.id],
    queryFn: () => getCatalogRepository().getWorkspace(auth.session!.user.id),
  });
  return (
    <AppShell title="Именные подарки" description="Один заказ — одна наклейка с QR">
      {workspace.data ? (
        <GiftOrders
          key={workspace.data.accountId}
          account={workspace.data.accountId}
          writable={
            auth.mode !== "demo" &&
            workspace.data.canWrite &&
            ["owner", "manager", "superadmin"].includes(workspace.data.memberRole)
          }
        />
      ) : (
        <p role="status">{workspace.isError ? "Кабинет недоступен" : "Загружаем кабинет…"}</p>
      )}
    </AppShell>
  );
}
function GiftOrders({ account, writable }: { account: string; writable: boolean }) {
  const [params, setParams] = useSearchParams();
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
  const current = orders.data?.find((o) => o.id === id);
  return (
    <>
      {balance.data && (
        <p className="gift-balance" role="status">
          Остаток пакета:{" "}
          {balance.data.limits.arItems === null
            ? "без ограничений"
            : Math.max(0, balance.data.limits.arItems - balance.data.usage.arItems)}
        </p>
      )}
      <GiftEditor
        key={id || "new"}
        account={account}
        order={id}
        initialStyle={current?.product_type?.slice(prefix.length)}
        writable={writable}
        onSaved={async (id) => {
          await Promise.all([
            orders.refetch(),
            cache.invalidateQueries({ queryKey: ["settings", "entitlements", account] }),
            cache.invalidateQueries({ queryKey: ["ar-items", account] }),
            cache.invalidateQueries({ queryKey: ["dashboard", "projects", account] }),
            cache.invalidateQueries({ queryKey: ["catalog"] }),
          ]);
          setParams({ order: id });
        }}
      />
      <Panel className="gift-list">
        <h2>Ваши подарки</h2>
        {id && <Button onClick={() => setParams({})}>Новый подарок</Button>}
        {orders.isPending && <p role="status">Загружаем подарки…</p>}
        {orders.data?.length === 0 && <p>Здесь появятся сохранённые наклейки.</p>}
        {orders.isError ? (
          <p role="alert">Не удалось загрузить список заказов</p>
        ) : (
          orders.data?.map((o) => (
            <p key={o.id}>
              <Link to={"?order=" + o.id}>{o.name}</Link> · {o.product_type?.slice(prefix.length)}
            </p>
          ))
        )}
      </Panel>
    </>
  );
}
function GiftEditor({
  account,
  order,
  initialStyle,
  writable,
  onSaved,
}: {
  account: string;
  order: string | null;
  initialStyle?: string;
  writable: boolean;
  onSaved: (id: string) => Promise<void>;
}) {
  const navigate = useNavigate();
  const [request] = useState(() => crypto.randomUUID());
  const [name, setName] = useState("");
  const [draftStyle, setStyle] = useState<GiftStyle>("Kinder");
  const style =
    order && initialStyle && Object.hasOwn(giftStyles, initialStyle) ? (initialStyle as GiftStyle) : draftStyle;
  const [file, setFile] = useState<File>();
  const [consent, setConsent] = useState(false);
  const [placement, setPlacement] = useState({ zoom: 1, x: 0.5, y: 0.5 });
  const [preview, setPreview] = useState("");
  const [pdf, setPdf] = useState("");
  const [width, setWidth] = useState(80);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  const saved = useQuery({
    queryKey: ["gift-marker", account, order],
    enabled: !!order,
    queryFn: async () => {
      const repo = await getPostcardRepository();
      const [card] = await repo.listCards(account, order!);
      if (!card) throw new Error("Подарок не найден.");
      if (!card.print_marker_asset_id) return { card, blob: null };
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
      return { card, blob: await res.blob() };
    },
  });
  const code = useQuery({
    queryKey: ["gift-activation", account, order],
    enabled: !!saved.data?.blob && writable && !saved.data.card.activated_at,
    queryFn: async () => (await getPostcardRepository()).getShopCode(account, account),
  });
  useEffect(() => {
    let active = true,
      url = "";
    const task = saved.data?.blob ? Promise.resolve(saved.data.blob) : file ? renderGift(file, style, placement) : null;
    task
      ?.then((blob) => {
        if (active) {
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
  }, [file, style, placement, saved.data]);
  useEffect(() => {
    let active = true,
      url = "";
    const data = saved.data;
    if (data?.blob && width >= 50 && width <= 100)
      void createPostcardPdf("milka-gift", [{ publicToken: data.card.public_token, blob: data.blob }], "photo", {
        stickerWidthMm: width,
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
  async function save() {
    if (!writable || !file || !consent || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const repo = await getPostcardRepository();
      await repo.createShop(account, { name: "Именные подарки", address: "" }, account);
      const id =
        order ??
        (
          await repo.createBatch(
            account,
            { name: name.trim(), quantity: 1, templateCode: "milka-gift", productType: prefix + style },
            request,
          )
        ).id;
      const [card] = await repo.listCards(account, id);
      if (!card.shop_id)
        await repo.moveCards(account, { kind: "assign", shopId: account, cardIds: [card.id] }, card.id);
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
          await renderGift(file, style, placement, card.public_token),
          new AbortController().signal,
        );
      }
      if (order) await saved.refetch();
      await onSaved(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить заказ. Повторите попытку.");
    } finally {
      lock.current = false;
      setBusy(false);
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
  return (
    <Panel className="gift-editor">
      <h2>{ready ? "Готовая наклейка" : "Создать именной подарок"}</h2>
      {ready && preview && (
        <img
          src={preview}
          width="220"
          style={{ maxWidth: "100%", height: "auto" }}
          alt="Макет наклейки с местом для QR-кода"
        />
      )}
      {ready && saved.data ? (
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
            Размер при печати {width} × {width * 1.5} мм. Выберите масштаб 100%.
          </p>
          {pdf && (
            <a className="btn btn-primary" href={pdf} target="_blank" rel="noreferrer">
              Открыть для печати / PDF
            </a>
          )}
          <p>Ролик можно добавить сейчас или после печати. QR на наклейке останется тем же.</p>
          {saved.data.card.ar_item_id && <p>Работа уже учтена в пакете. Добавление видео не меняет остаток.</p>}
          {code.data && (
            <p>
              Код для первой загрузки: <strong>{code.data}</strong>. Передайте его покупателю отдельно.
            </p>
          )}
          {code.isError && <button onClick={() => void code.refetch()}>Повторить получение кода</button>}
          <Button
            disabled={busy || (!saved.data.card.activated_at && !code.data)}
            onClick={async () => {
              const card = saved.data!.card;
              if (lock.current) return;
              lock.current = true;
              setBusy(true);
              setError("");
              try {
                if (!card.activated_at) {
                  const { readEditToken, createEditToken } = await import("./buyer/postcardBuyerAccess");
                  const { PostcardBuyerApi } = await import("./buyer/postcardBuyerApi");
                  await new PostcardBuyerApi().claim(
                    card.public_token,
                    code.data!,
                    readEditToken(card.public_token) ?? createEditToken(card.public_token),
                  );
                }
                navigate("/card/" + card.public_token);
              } catch {
                setError("Не удалось открыть загрузку. Проверьте подписку и остаток оживлений.");
              } finally {
                lock.current = false;
                setBusy(false);
              }
            }}
          >
            {saved.data.card.activated_at ? "Открыть подарок" : "Добавить видео сейчас"}
          </Button>
        </>
      ) : (
        <fieldset disabled={busy || (!writable && !!order)} className="gift-order-fields">
          {!order && (
            <label>
              Название заказа
              <input
                value={name}
                maxLength={120}
                onChange={(e) => setName(e.target.value)}
                placeholder="Например, подарок на день рождения"
              />
            </label>
          )}
          <fieldset className="gift-styles" disabled={!!order}>
            <legend>Оформление наклейки</legend>
            <div className="gift-style-grid">
              {(Object.keys(giftStyles) as GiftStyle[]).map((option) => (
                <label key={option} className="gift-style-option">
                  <img
                    alt=""
                    width={192}
                    height={288}
                    src={import.meta.env.BASE_URL + "postcards/previews/gift-" + thumbnail[option] + ".webp"}
                  />
                  <span>
                    <input
                      type="radio"
                      name="gift-style"
                      value={option}
                      checked={style === option}
                      onChange={() => {
                        setPreview("");
                        setStyle(option);
                      }}
                    />
                    {option}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="gift-permission">
            <label>
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>Подтверждаю право использовать материалы этого подарка и показывать их по QR-коду.</span>
            </label>
            <ConsentDetails>
              Заказчик загружает фотографии, видео и звук, которые вправе использовать, и получает необходимые согласия
              изображённых людей или их законных представителей.
            </ConsentDetails>
          </div>
          <label className="gift-upload">
            <ImagePlus aria-hidden="true" size={26} />
            <strong>{style === "Готовый макет" ? "Ваш готовый макет" : "Фотография для рамки"}</strong>
            <small>{!consent ? "Сначала подтвердите право на материалы" : file?.name || "JPEG, PNG или WebP"}</small>
            <span>{file ? "Заменить изображение" : "Выбрать изображение"}</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={!consent}
              onChange={(e) => {
                setError("");
                setPreview("");
                setFile(e.target.files?.[0]);
                setPlacement({ zoom: 1, x: 0.5, y: 0.5 });
              }}
            />
          </label>
          {file && preview && (
            <figure className="gift-proof">
              <img src={preview} alt="Предпросмотр вашей наклейки" />
              <figcaption>Предпросмотр наклейки</figcaption>
            </figure>
          )}
          {file &&
            (["zoom", "x", "y"] as const).map((k) => (
              <label key={k}>
                {{ zoom: "Масштаб", x: "По горизонтали", y: "По вертикали" }[k]}
                <input
                  type="range"
                  min={k === "zoom" ? 1 : 0}
                  max={k === "zoom" ? 3 : 1}
                  step=".01"
                  value={placement[k]}
                  onChange={(e) => {
                    setPreview("");
                    setPlacement({ ...placement, [k]: Number(e.target.value) });
                  }}
                />
              </label>
            ))}
          <p className="gift-cost">Сохранение наклейки расходует одну работу из пакета, даже без видео.</p>
          <Button
            disabled={!writable || !preview || !file || !consent || (!order && !name.trim())}
            onClick={() => void save()}
          >
            {busy ? "Сохраняем…" : "Сохранить наклейку с QR"}
          </Button>
        </fieldset>
      )}
      {!writable && !ready && <p>Для сохранения нужен рабочий кабинет с правом записи.</p>}
      {error && <p role="alert">{error}</p>}
    </Panel>
  );
}
