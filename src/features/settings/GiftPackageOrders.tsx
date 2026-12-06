import { PartnerCheckout } from "./PartnerCheckout";
import { YooTestCheckout } from "./YooTestCheckout";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { Button, Panel } from "../../shared/ui";

const cost = (kopecks: number) => (kopecks / 100).toLocaleString("ru-RU", { style: "currency", currency: "RUB" });

export function GiftPackageOrders({ accountId }: { accountId?: string }) {
  const client = getSupabaseBrowserClient();
  const cache = useQueryClient();
  const [confirm, setConfirm] = useState<string>();
  const [amount, setAmount] = useState("1");
  const qty = Number(amount);
  const valid = Number.isInteger(qty) && qty > 0 && qty <= 2147483647;
  const orders = useQuery({
    queryKey: ["gift-orders", accountId ?? "administration"],
    enabled: Boolean(client),
    queryFn: async () => {
      const result = await client!
        .rpc("gift_list_requests", accountId ? { p_account_id: accountId } : {})
        .throwOnError();
      return result.data ?? [];
    },
  });
  const products = useQuery({
    queryKey: ["gift-products", accountId],
    enabled: Boolean(client && accountId),
    queryFn: async () => {
      const result = await client!
        .from("subscription_plans")
        .select("id,code,name,product_kind,ar_item_limit,duration_days,price_kopecks")
        .eq("is_active", true)
        .in("code", ["gift_monthly_25", "gift_extra_photo"])
        .gt("ar_item_limit", 0)
        .gt("price_kopecks", 0)
        .order("price_kopecks")
        .throwOnError();
      return result.data ?? [];
    },
  });
  const extra = products.data?.find((plan) => plan.code === "gift_extra_photo");
  const action = useMutation({
    mutationFn: async ({ id, paid }: { id: string; paid?: boolean }) => {
      if (accountId && id === "volume")
        await client!
          .rpc("gift_request_volume", { p_account_id: accountId, p_quantity: qty, p_id: crypto.randomUUID() })
          .throwOnError();
      else if (accountId)
        await client!
          .rpc("gift_request_package", { p_account_id: accountId, p_plan_id: id, p_id: crypto.randomUUID() })
          .throwOnError();
      else await client!.rpc("gift_review_request", { p_id: id, p_paid: paid === true }).throwOnError();
    },
    onSuccess: async () => {
      setConfirm(undefined);
      await cache.invalidateQueries({ queryKey: ["gift-orders"] });
    },
  });
  if (!client) return null;
  const pending = orders.data?.some((order) => order.state === "pending");
  const Manual = accountId ? "details" : "div";
  return (
    <Panel>
      <section id="gift-packages">
        {!accountId && <h2>Заявки продавцов на оплату</h2>}
        {accountId && <PartnerCheckout key={accountId} account={accountId} />}
        <Manual className={accountId ? "pay-manual" : undefined}>
          {accountId && <summary>Оплата через администратора</summary>}
          {accountId && (
            <p>
              Для оплаты вручную выберите пакет ниже. Администратор согласует оплату и активирует его после получения
              денег.
            </p>
          )}
          {accountId && <YooTestCheckout account={accountId} />}
          {orders.isPending && <p role="status">Загружаем заявки…</p>}
          {(orders.isError || products.isError || action.isError) && (
            <p role="alert">Не удалось обработать запрос. Проверьте доступ и актуальность пакета.</p>
          )}
          {orders.data?.map((order) => (
            <div key={order.id}>
              <strong>{accountId ? order.plan_name : order.account_name + " · " + order.plan_name}</strong>
              <p>
                {order.credits} оживлений · {cost(order.price)} ·{" "}
                {order.state === "pending" ? "Ожидает оплаты" : order.state === "applied" ? "Начислено" : "Отклонено"}
              </p>
              {!accountId &&
                (confirm === order.id ? (
                  <>
                    <p>
                      Вы получили {cost(order.price)} от продавца «{order.account_name}»?
                    </p>
                    <Button disabled={action.isPending} onClick={() => action.mutate({ id: order.id, paid: true })}>
                      Да, начислить пакет
                    </Button>
                    <Button variant="quiet" onClick={() => setConfirm(undefined)}>
                      Назад
                    </Button>
                  </>
                ) : (
                  <>
                    <Button disabled={action.isPending} onClick={() => setConfirm(order.id)}>
                      Подтвердить оплату
                    </Button>
                    <Button
                      variant="quiet"
                      disabled={action.isPending}
                      onClick={() => {
                        if (window.confirm("Отклонить эту заявку?")) action.mutate({ id: order.id, paid: false });
                      }}
                    >
                      Отклонить
                    </Button>
                  </>
                ))}
            </div>
          ))}
          {!accountId && orders.data?.length === 0 && <p>Новых заявок нет.</p>}
          {accountId &&
            !pending &&
            products.data
              ?.filter((plan) => plan.code === "gift_monthly_25")
              .map((plan) => (
                <div key={plan.id}>
                  <strong>{plan.name}</strong>
                  <p>
                    {plan.product_kind === "addon" ? "Дополнение" : "Подписка"} · {plan.ar_item_limit} оживлений ·{" "}
                    {cost(plan.price_kopecks)}
                    {plan.duration_days ? " · " + plan.duration_days + " дн." : ""}
                  </p>
                  <Button
                    disabled={!orders.isSuccess || action.isPending}
                    onClick={() => action.mutate({ id: plan.id })}
                  >
                    Запросить пакет
                  </Button>
                </div>
              ))}
          {accountId && !pending && extra && (
            <div>
              <h3>Докупить оживления</h3>
              <p>Каждое дополнительное фото — {cost(extra.price_kopecks)}.</p>
              <label>
                Количество{" "}
                <input type="number" min="1" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
              {valid && (
                <p>
                  {qty} × {cost(extra.price_kopecks)} = {cost(qty * extra.price_kopecks)}
                </p>
              )}
              <p>Остаток сохраняется после окончания подписки. Для новых оживлений нужна действующая подписка.</p>
              <Button
                disabled={!valid || !orders.isSuccess || action.isPending}
                onClick={() => action.mutate({ id: "volume" })}
              >
                Запросить докупку
              </Button>
            </div>
          )}
          {accountId && products.data?.length === 0 && (
            <p>Администратор пока не добавил платные пакеты с оживлениями.</p>
          )}
        </Manual>
      </section>
    </Panel>
  );
}
