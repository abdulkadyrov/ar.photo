import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";

const entries = z.array(z.object({
  id: z.string(), created_at: z.string(), title: z.string(), quantity: z.number(),
  total: z.number(), state: z.enum(["pending", "succeeded", "canceled"]),
  sandbox: z.boolean(), source: z.string(),
}));
const workCount = new Intl.PluralRules("ru");
const workWord = (count: number) => ({ one: "работа", few: "работы", many: "работ" })[workCount.select(count) as "one" | "few" | "many"] ?? "работ";
const status = { pending: "Ожидает оплаты", succeeded: "Начислено", canceled: "Отменено" };

export function PurchaseHistory({ account, paymentState }: { account: string; paymentState?: string }) {
  const history = useQuery({
    queryKey: ["purchase-history", account, paymentState],
    queryFn: async () => {
      const result = await getSupabaseBrowserClient()!.rpc("purchase_history", { p_account: account }).throwOnError();
      return entries.parse(result.data);
    },
    refetchInterval: 15000,
  });
  return (
    <section className="purchase-history" aria-labelledby="purchase-history-title">
      <h3 id="purchase-history-title">История покупок</h3>
      {history.isPending ? <p role="status">Загружаем покупки…</p> : null}
      {history.isError ? <p role="alert">Не удалось загрузить историю. <button type="button" onClick={() => void history.refetch()}>Повторить</button></p> : null}
      {history.data?.length === 0 ? <p>Здесь появятся ваши заказы и начисленные работы.</p> : null}
      {history.data?.map(entry => (
        <article key={entry.id} className="purchase-entry">
          <div><strong>{entry.title}</strong><p>{entry.quantity} {workWord(entry.quantity)} · {entry.source === "manual" ? "Через администратора" : "Онлайн-оплата"}{entry.sandbox ? " · Тест" : ""}</p></div>
          <strong>{(entry.total / 100).toLocaleString("ru-RU")} ₽</strong>
          <time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString("ru-RU")}</time>
          <span className={"purchase-status purchase-status-" + entry.state}>{status[entry.state]}</span>
        </article>
      ))}
    </section>
  );
}
