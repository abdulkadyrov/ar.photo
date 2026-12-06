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
async function provider(sandbox: boolean, path: string, options: RequestInit = {}) {
  const secret = Deno.env.get(sandbox ? "YUKASSA_TEST_SECRET" : "YUKASSA_LIVE_SECRET") ?? "";
  if (!secret.startsWith(sandbox ? "test_" : "live_")) throw new Error("shop unavailable");
  const shop = sandbox ? "1556585" : "1554929";
  const res = await fetch("https://api.yookassa.ru/v3/payments" + path, {
    ...options, signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json", Authorization: "Basic " + btoa(shop + ":" + secret), ...options.headers },
  });
  if (!res.ok) throw new Error("provider");
  return await res.json();
}
async function record(payment: Awaited<ReturnType<typeof provider>>, order: string, sandbox: boolean) {
  if (!uuid.test(payment.id) || !uuid.test(order) || payment.metadata?.khz_work_order !== order ||
      payment.test !== sandbox || payment.recipient?.account_id !== (sandbox ? "1556585" : "1554929") ||
      payment.amount?.currency !== "RUB" || !/^\d+\.\d{2}$/.test(payment.amount.value) ||
      !["pending","succeeded","canceled"].includes(payment.status) || (payment.status==="succeeded" && payment.paid !== true))
    throw new Error("invalid payment");
  await rpc("online_work_record",{p_order:order,p_payment:payment.id,p_state:payment.status,
    p_total:Number(payment.amount.value.replace(".","")),p_sandbox:sandbox});
}
Deno.serve(async (req) => {
  if (req.method==="OPTIONS") return new Response(null,{status:204,headers});
  if (req.method!=="POST") return reply({},405);
  try {
    const body=await req.json();
    if (new URL(req.url).pathname.endsWith("/notify")) {
      const id=body.object?.id, order=body.object?.metadata?.khz_work_order;
      if (body.type!=="notification" || !["payment.succeeded","payment.canceled"].includes(body.event) || !uuid.test(id)) return reply({},400);
      if (!order) return reply({});
      if (!uuid.test(order)) return reply({},400);
      const sandbox=body.object.test===true;
      await record(await provider(sandbox,"/"+id),order,sandbox);
      return reply({});
    }
    const token=req.headers.get("authorization");
    if (!token?.startsWith("Bearer ") || !uuid.test(body.account) || !uuid.test(body.order) || typeof body.sandbox!=="boolean") return reply({},403);
    if (body.method !== undefined && !["sbp","bank_card","tinkoff_bank"].includes(body.method)) return reply({},400);
    const ord=await rpc("online_work_order",{p_account:body.account,p_order:body.order,p_sku:body.sku,p_quantity:body.quantity,p_sandbox:body.sandbox},token);
    if (ord.state!=="pending") return reply({state:ord.state});
    const title=body.sku==="single"?"Одна работа без подписки":body.sku==="monthly"?"25 работ на 30 дней":"Дополнительные работы × "+body.quantity;
    const payment=ord.payment?await provider(body.sandbox,"/"+ord.payment):await provider(body.sandbox,"",{
      method:"POST",headers:{"Idempotence-Key":ord.id},body:JSON.stringify({
        ...(body.method ? {payment_method_data:{type:body.method}} : {}),
        amount:{value:(ord.total/100).toFixed(2),currency:"RUB"},capture:true,
        confirmation:{type:"redirect",return_url:origin+"/ar.photo/settings/subscription"},
        description:"Хан Зама · "+title,metadata:{khz_work_order:ord.id}
      })
    });
    await record(payment,ord.id,body.sandbox);
    return reply({state:payment.status,total:ord.total,url:payment.confirmation?.confirmation_url});
  } catch { return reply({error:"Не удалось оформить или проверить платёж"},503); }
});
