import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { Button } from "../../shared/ui";

const statusSchema = z.object({
  enabled: z.boolean(),
  order: z.object({ id: z.string(), state: z.enum(["pending", "succeeded", "canceled"]) }).nullish(),
});
export function YooTestCheckout({ account }: { account: string }) {
  const client = getSupabaseBrowserClient()!;
  const cache = useQueryClient();
  const status = useQuery({
    queryKey: ["yookassa-test", account],
    queryFn: async () => {
      let result = statusSchema.parse(
        (await client.rpc("yookassa_test_status", { p_account: account }).throwOnError()).data,
      );
      if (result.order?.state === "pending") {
        await client.functions.invoke("yookassa-test", { body: { account, action: "refresh" } });
        result = statusSchema.parse(
          (await client.rpc("yookassa_test_status", { p_account: account }).throwOnError()).data,
        );
      }
      if (result.order?.state === "succeeded")
        await cache.invalidateQueries({ queryKey: ["settings", "entitlements", account] });
      return result;
    },
    refetchInterval: (query) => (query.state.data?.order?.state === "pending" ? 5000 : false),
  });
  const checkout = useMutation({
    mutationFn: async () => {
      const { data, error } = await client.functions.invoke("yookassa-test", { body: { account, action: "checkout" } });
      if (error) throw error;
      if (data?.state === "pending" && data.url) {
        const target = new URL(data.url);
        if (target.protocol !== "https:" || !["yoomoney.ru", "yookassa.ru"].includes(target.hostname))
          throw new Error("checkout");
        window.location.assign(target.href);
      } else await status.refetch();
    },
  });
  if (!status.data?.enabled) return null;
  return (
    <section>
      <h3>Тестовая оплата ЮKassa</h3>
      <p>25 работ на 30 дней · 2 500 ₽ тестовыми средствами.</p>
      {status.data.order?.state === "succeeded" && <p role="status">Платёж подтверждён. Начислено 25 работ.</p>}
      {status.data.order?.state === "canceled" && <p role="status">Оплата отменена.</p>}
      <Button disabled={checkout.isPending} onClick={() => checkout.mutate()}>
        {status.data.order?.state === "pending" ? "Продолжить тестовую оплату" : "Оплатить тестовый пакет"}
      </Button>
      {checkout.isError && <p role="alert">Тестовая оплата недоступна. Повторите попытку.</p>}
    </section>
  );
}
