import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { Button } from "../../shared/ui";

type Product = "single" | "monthly" | "extra";
type Order = { order: string; sku: Product; quantity: number };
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

  const [quantity, setQuantity] = useState("1");
  const mode = useQuery({
    queryKey: ["payment-mode", account],
    queryFn: async () => {
      const { data } = await client.rpc("yookassa_test_status", { p_account: account }).throwOnError();
      return Boolean(data && typeof data === "object" && "enabled" in data && data.enabled);
    },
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
      localStorage.setItem(storageKey, JSON.stringify(order));
      setPending(order);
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
    checkout.mutate({ order: crypto.randomUUID(), sku, quantity: qty });
  };
  const qty = Number(quantity);
  return (
    <section>
      <h3>{mode.data ? "Онлайн-оплата тестовыми средствами" : "Онлайн-оплата"}</h3>
      {pending && !finished ? (
        <>
          <p>Есть незавершённый платёж. Начисление произойдёт после подтверждения ЮKassa.</p>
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
        </>
      ) : (
        <>
          <p>Разовая работа без подписки. Одной оплаты хватает на один подарок с QR и последующую загрузку видео.</p>
          <Button disabled={disabled} onClick={() => buy("single")}>
            Купить одну работу за 200 ₽
          </Button>
          <p>Подписка на 30 дней. Включает 25 работ.</p>
          <Button disabled={disabled} onClick={() => buy("monthly")}>
            Оплатить 25 работ за 2 500 ₽
          </Button>
          <p>С действующей подпиской можно докупить работы по 100 ₽.</p>
          <label>
            Количество работ для докупки{" "}
            <input type="number" min="1" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </label>
          <Button
            disabled={disabled || !Number.isInteger(qty) || qty < 1 || qty > 999999}
            onClick={() => buy("extra", qty)}
          >
            Оплатить докупку{qty > 0 ? " · " + (100 * qty).toLocaleString("ru-RU") + " ₽" : ""}
          </Button>
        </>
      )}
      {message && <p role="status">{message}</p>}
      {(checkout.isError || completion.isError || mode.isError) && (
        <p role="alert">Не удалось проверить платёж. Для докупки по 100 ₽ нужна действующая подписка.</p>
      )}
    </section>
  );
}
