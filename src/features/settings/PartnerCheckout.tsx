import { PurchaseHistory } from "./PurchaseHistory";
import { Clock3 } from "lucide-react";
import "./partnerPay.css";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { Button } from "../../shared/ui";

type Product = "single" | "monthly" | "extra";
type PaymentMethod = "sbp" | "bank_card" | "tinkoff_bank";
type Order = { order: string; sku: Product; quantity: number; price?: number; method?: PaymentMethod };
export function PartnerCheckout({ account }: { account: string }) {
  const client = getSupabaseBrowserClient()!;
  const cache = useQueryClient();
  const storageKey = "khz-checkout:" + account;
  const [pending, setPending] = useState<Order | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) || "null");
    } catch {
      return null;
    }
  });

  const [method, setMethod] = useState<PaymentMethod>("sbp");
  const [quantity, setQuantity] = useState("1");
  const mode = useQuery({
    queryKey: ["payment-mode", account],
    queryFn: async () => {
      const { data } = await client.rpc("yookassa_test_status", { p_account: account }).throwOnError();
      return Boolean(data && typeof data === "object" && "enabled" in data && data.enabled);
    },
  });
  const singlePrice = useQuery({
    queryKey: ["single-work-price", account],
    queryFn: async () => (await client.rpc("single_work_price", { p_account: account }).throwOnError()).data,
    refetchInterval: 10000,
  });
  const reserved = useQuery({
    queryKey: ["pending-single-offer", account],
    queryFn: async () => (await client.rpc("pending_single_work_offer", { p_account: account }).throwOnError()).data,
    enabled: !pending,
    staleTime: 0,
  });
  async function request(order: Order) {
    const { data, error } = await client.functions.invoke("yookassa", {
      body: { account, sandbox: mode.data, ...order },
    });
    if (error) throw error;
    return data;
  }
  const completion = useQuery({
    queryKey: ["payment-state", account, pending?.order],
    enabled: !!pending && mode.isSuccess,
    queryFn: () => request(pending!),
    refetchInterval: (q) => (q.state.data?.state === "pending" ? 5000 : false),
  });
  const state = completion.data?.state;
  const finished = state === "succeeded" || state === "canceled";
  const credits = pending?.sku === "monthly" ? 25 : pending?.quantity;
  const message =
    finished && pending
      ? state === "canceled"
        ? "Оплата отменена."
        : "Оплата подтверждена. Начислено работ: " + credits + "."
      : "";
  useEffect(() => {
    if (!pending || !finished) return;
    localStorage.removeItem(storageKey);
    void cache.invalidateQueries({ queryKey: ["settings", "entitlements", account] });
    void cache.invalidateQueries({ queryKey: ["catalog", "workspace"] });
  }, [finished, pending, account, cache, storageKey]);
  const checkout = useMutation({
    mutationFn: async (order: Order) => {
      const data = await request(order);
      localStorage.setItem(storageKey, JSON.stringify({ ...order, price: data.total ? data.total / 100 : order.price }));
      setPending({ ...order, price: data.total ? data.total / 100 : order.price });
      if (data.state === "pending" && data.url) {
        const url = new URL(data.url);
        if (url.protocol !== "https:" || !["yoomoney.ru", "yookassa.ru"].includes(url.hostname))
          throw new Error("checkout");
        window.location.assign(url.href);
      } else await cache.invalidateQueries({ queryKey: ["payment-state", account, order.order] });
    },
  });
  const disabled = checkout.isPending || !mode.isSuccess;
  const buy = (sku: Product, qty = 1) => {
    checkout.mutate({ order: crypto.randomUUID(), sku, quantity: qty, method });
  };
  const qty = Number(quantity);
  const unitPrice = qty >= 100 ? 90 : qty >= 50 ? 100 : qty >= 20 ? 110 : qty >= 10 ? 120 : 130;
  return (
    <section className="partner-pay">
      <h3>{mode.data ? "Онлайн-оплата тестовыми средствами" : "Онлайн-оплата"}</h3>
      {!pending || finished ? (
        <fieldset className="pay-methods" disabled={checkout.isPending}>
          <legend>Способ оплаты</legend>
          {([["sbp", "СБП"], ["bank_card", "Банковская карта"], ["tinkoff_bank", "T-Pay"]] as const).map(([value, label]) => (
            <label key={value}>
              <input type="radio" name="payment-method" value={value} checked={method === value} onChange={() => setMethod(value)} />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {pending && !finished ? (
        <div className="pay-pending">
          <span className="pay-status">
            <Clock3 size={16} /> Ожидает оплаты
          </span>
          <strong className="pay-price">
            {(pending.sku === "monthly"
              ? 2500
              : pending.sku === "single"
                ? (pending.price ?? 200)
                : (pending.price ?? pending.quantity * 100)
            ).toLocaleString("ru-RU")}{" "}
            ₽
          </strong>
          <p>
            {pending.sku === "monthly"
              ? "25 работ · 30 дней"
              : pending.sku === "single"
                ? "Одна работа без подписки"
                : "Докупка · " + pending.quantity + " шт."}
          </p>
          <Button disabled={disabled} onClick={() => checkout.mutate(pending)}>
            Продолжить оплату
          </Button>
          <Button
            variant="quiet"
            onClick={() => {
              localStorage.removeItem(storageKey);
              setPending(null);
            }}
          >
            Выбрать другой заказ
          </Button>
        </div>
      ) : (
        <div className="pay-options">
          {reserved.data && !finished && (
            <article>
              <h4>Ваш заказ на одну работу</h4>
              <p>За вами сохранена цена 10 ₽.</p>
              <Button disabled={disabled} onClick={() => checkout.mutate({ order: reserved.data!, sku: "single", quantity: 1, price: 10, method })}>
                Продолжить оплату 10 ₽
              </Button>
            </article>
          )}
          <article>
            <h4>Разовая работа</h4>
            <p>Один подарок с QR без подписки.</p>
            <Button disabled={disabled || !singlePrice.isSuccess || (!finished && !!reserved.data)} onClick={() => buy("single")}>
              Купить одну работу за {singlePrice.data ?? 200} ₽
            </Button>
          </article>
          <article>
            <h4>Подписка</h4>
            <p>25 работ на 30 дней · 100 ₽ за работу. Остаток сохраняется.</p>
            <Button disabled={disabled} onClick={() => buy("monthly")}>
              Оплатить 25 работ за 2 500 ₽
            </Button>
          </article>
          <article>
            <h4>Докупка работ</h4>
            <p>Остаток сохраняется. Новые работы доступны при действующей подписке.</p>
            <label>
              Количество фото
              <input type="number" min="1" max="999999" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </label>
            <input aria-label="Выбрать количество фото" type="range" min="1" max="200" value={Math.min(200, Math.max(1, qty || 1))} onChange={(e) => setQuantity(e.target.value)} />
            <div className="pay-quantities">
              {[1,10,20,50,100,200].map(n => <button type="button" aria-pressed={qty === n} key={n} onClick={() => setQuantity(String(n))}>{n}</button>)}
            </div>
            <div className="pay-calculation" aria-live="polite">
              <span>{Number.isInteger(qty) && qty > 0 ? qty.toLocaleString("ru-RU") : "—"} фото</span>
              <strong>{unitPrice} ₽ / фото</strong>
              <span>Итого</span>
              <strong>{Number.isInteger(qty) && qty > 0 ? (qty * unitPrice).toLocaleString("ru-RU") + " ₽" : "—"}</strong>
            </div>
            <p className="pay-volume-note">1–9 · 130 ₽ / 10–19 · 120 ₽ / 20–49 · 110 ₽ / 50–99 · 100 ₽ / от 100 · 90 ₽</p>
            <Button
              disabled={disabled || !Number.isInteger(qty) || qty < 1 || qty > 999999}
              onClick={() => buy("extra", qty)}
            >
              Оплатить докупку{qty > 0 ? " · " + (unitPrice * qty).toLocaleString("ru-RU") + " ₽" : ""}
            </Button>
          </article>
        </div>
      )}
      <PurchaseHistory account={account} paymentState={state} />
      {message && <p role="status">{message}</p>}
      {(checkout.isError || completion.isError || mode.isError) && (
        <p role="alert">Не удалось проверить платёж. Для докупки нужна действующая подписка.</p>
      )}
    </section>
  );
}
