import { PurchaseHistory } from "./PurchaseHistory";
import { Clock3 } from "lucide-react";
import "./partnerPay.css";
import { useEffect, useRef, useState } from "react";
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

  const paymentDialog = useRef<HTMLDialogElement>(null);
  const [selection, setSelection] = useState<Order | null>(null);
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
    if (error) {
      const response = "context" in error ? error.context : null;
      const detail = response instanceof Response ? await response.clone().json().catch(() => null) : null;
      throw new Error(typeof detail?.error === "string" ? detail.error : "Не удалось связаться с сервисом оплаты. Проверьте соединение и повторите попытку.");
    }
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
    setMethod(mode.data ? "bank_card" : "sbp");
    setSelection({ order: crypto.randomUUID(), sku, quantity: qty });
    paymentDialog.current?.showModal();
  };
  const qty = Number(quantity);
  const unitPrice = qty >= 100 ? 90 : qty >= 50 ? 100 : qty >= 20 ? 110 : qty >= 10 ? 120 : 130;
  return (
    <section className="partner-pay">
      <h3>{mode.data ? "Тарифы · тестовая оплата" : "Выберите свой формат"}</h3>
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
          <article className="tariff-choice">
            <header><h4>Один подарок</h4><strong className="tariff-amount">{singlePrice.data ?? 200} ₽</strong><p>Разовая покупка без подписки</p></header>
            <div className="tariff-allowance">1 работа с фото и QR</div>
            <ul><li>Фото и видео в одной работе</li><li>QR-код для печати</li><li>Добавление видео сейчас или позже</li></ul>
            <Button disabled={disabled || !singlePrice.isSuccess || (!finished && !!reserved.data)} onClick={() => buy("single")}>
              Купить одну работу за {singlePrice.data ?? 200} ₽
            </Button>
          </article>
          <article className="tariff-choice tariff-choice-featured">
            <header><h4>Для партнёра</h4><strong className="tariff-amount">2 500 ₽ <small>/ 30 дней</small></strong><p>Для регулярных заказов</p></header>
            <div className="tariff-allowance">25 работ · 100 ₽ за работу</div>
            <ul><li>Создание работ с QR-кодом</li><li>Докупка фото со скидкой от объёма</li><li>Неиспользованный остаток сохраняется</li></ul>
            <Button disabled={disabled} onClick={() => buy("monthly")}>
              Оплатить 25 работ за 2 500 ₽
            </Button>
          </article>
          <article className="tariff-topup">
            <h4>Пополнить баланс фото</h4>
            <p>Остаток сохраняется. Новые работы доступны при действующей подписке.</p>
            <div className="topup-quantity-row">
              <label htmlFor="topup-quantity">Количество фото</label>
              <div className="topup-stepper">
                <button type="button" aria-label="Уменьшить количество фото" disabled={qty <= 1} onClick={() => setQuantity(String(Math.max(1, (qty || 1) - 1)))}>−</button>
                <input id="topup-quantity" type="number" min="1" max="999999" step="1" value={quantity} onChange={e => setQuantity(e.target.value)} />
                <button type="button" aria-label="Увеличить количество фото" disabled={qty >= 999999} onClick={() => setQuantity(String(Math.min(999999, (qty || 0) + 1)))}>+</button>
              </div>
            </div>
            <input aria-label="Выбрать количество фото" type="range" min="1" max="200" value={Math.min(200, Math.max(1, qty || 1))} onChange={e => setQuantity(e.target.value)} />
            <div className="pay-quantities">
              {[10,20,50,100,200].map(n => <button type="button" aria-pressed={qty === n} key={n} onClick={() => setQuantity(String(n))}>{n}</button>)}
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
      <dialog ref={paymentDialog} className="tariff-checkout-dialog" aria-labelledby="tariff-checkout-title" onClick={e => { if (e.target === e.currentTarget && !checkout.isPending) paymentDialog.current?.close(); }}>
        <div className="tariff-checkout-heading">
          <h3 id="tariff-checkout-title">Оплата заказа</h3>
          <button type="button" aria-label="Закрыть оплату" disabled={checkout.isPending} onClick={() => paymentDialog.current?.close()}>×</button>
        </div>
        {selection && <>
          <p>{selection.sku === "monthly" ? "Подписка · 25 работ на 30 дней" : selection.sku === "single" ? "Одна работа без подписки" : selection.quantity + " фото на баланс"}</p>
          <strong className="tariff-amount">{(selection.sku === "monthly" ? 2500 : selection.sku === "single" ? singlePrice.data ?? 200 : selection.quantity * unitPrice).toLocaleString("ru-RU")} ₽</strong>
          <fieldset className="pay-methods" disabled={checkout.isPending}>
            <legend>Как вам удобно оплатить?</legend>
            {([["sbp", "СБП"], ["bank_card", "Банковская карта"], ["tinkoff_bank", "T-Pay"]] as const).filter(([value]) => !mode.data || value === "bank_card").map(([value, label]) => (
              <label key={value}><input type="radio" name="payment-method" checked={method === value} onChange={() => setMethod(value)} /><span>{label}</span></label>
            ))}
          </fieldset>
          <Button disabled={disabled} onClick={() => checkout.mutate({ ...selection, method })}>{checkout.isPending ? "Открываем оплату…" : "Перейти к оплате"}</Button>
          <p className="tariff-payment-note">Оплата через ЮKassa. Работы начисляются после подтверждения платежа.</p>
          {checkout.isError && <p role="alert">{checkout.error.message}</p>}
        </>}
      </dialog>
      <PurchaseHistory account={account} paymentState={state} />
      {message && <p role="status">{message}</p>}
      {(checkout.isError || completion.isError || mode.isError) && (
        <p role="alert">{checkout.error?.message ?? completion.error?.message ?? "Не удалось загрузить настройки оплаты. Обновите страницу."}</p>
      )}
    </section>
  );
}
