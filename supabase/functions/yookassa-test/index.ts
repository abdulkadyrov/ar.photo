// Fixed test shop and product. The browser never supplies a price or a credit count.
const shop = "1556585";
const origin = "https://khanzama.ru";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const headers = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Cache-Control": "no-store",
};
const reply = (value: unknown, status = 200) => Response.json(value, { status, headers });
const api = Deno.env.get("SUPABASE_URL")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
async function rpc(name: string, args: unknown, token?: string) {
  const res = await fetch(api + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: {
      apikey: token ? anon : service,
      Authorization: token ?? "Bearer " + service,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error("database");
  const raw = await res.text();
  return raw ? JSON.parse(raw) : null;
}
async function provider(path: string, options: RequestInit = {}) {
  const key = Deno.env.get("YUKASSA_TEST_SECRET") ?? "";
  if (!key.startsWith("test_")) throw new Error("not configured");
  const res = await fetch("https://api.yookassa.ru/v3/payments" + path, {
    ...options,
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: "Basic " + btoa(shop + ":" + key),
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
  if (!res.ok) throw new Error("provider");
  return await res.json();
}
async function record(payment: Record<string, any>, order: string) {
  if (
    !uuid.test(order) ||
    !uuid.test(payment.id) ||
    payment.test !== true ||
    payment.recipient?.account_id !== shop ||
    payment.metadata?.khz_order !== order ||
    payment.amount?.value !== "2500.00" ||
    payment.amount.currency !== "RUB" ||
    !["pending", "succeeded", "canceled"].includes(payment.status) ||
    (payment.status === "succeeded" && payment.paid !== true)
  )
    throw new Error("unexpected payment");
  await rpc("yookassa_test_record", { p_order: order, p_payment: payment.id, p_state: payment.status });
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply({}, 405);
  try {
    const body = await req.json();
    if (new URL(req.url).pathname.endsWith("/notify")) {
      if (body.object?.metadata?.khz_work_order) {
        return await fetch(api + "/functions/v1/yookassa/notify", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
      }
      const id = body.object?.id,
        order = body.object?.metadata?.khz_order;
      if (
        body.type !== "notification" ||
        !["payment.succeeded", "payment.canceled"].includes(body.event) ||
        !uuid.test(id) ||
        !uuid.test(order)
      )
        return reply({}, 400);
      const payment = await provider("/" + id);
      await record(payment, order);
      return reply({});
    }
    const token = req.headers.get("authorization");
    if (!token?.startsWith("Bearer ") || !uuid.test(body.account)) return reply({}, 403);
    const status = await rpc("yookassa_test_status", { p_account: body.account }, token);
    if (!status?.enabled) return reply({}, 403);
    let ord;
    if (body.action === "refresh") {
      ord = status.order;
      if (!ord?.payment || ord.state !== "pending") return reply(status);
    } else if (body.action === "checkout") {
      ord = await rpc("yookassa_test_checkout", { p_account: body.account }, token);
    } else return reply({}, 400);
    const payment = ord.payment
      ? await provider("/" + ord.payment)
      : await provider("", {
          method: "POST",
          headers: { "Idempotence-Key": ord.id },
          body: JSON.stringify({
            amount: { value: "2500.00", currency: "RUB" },
            capture: true,
            confirmation: { type: "redirect", return_url: origin + "/ar.photo/settings/subscription" },
            description: "Хан Зама · тестовая подписка на 25 работ",
            metadata: { khz_order: ord.id },
          }),
        });
    await record(payment, ord.id);
    return reply({ state: payment.status, url: payment.confirmation?.confirmation_url });
  } catch {
    return reply({ error: "Не удалось проверить тестовый платёж" }, 503);
  }
});
