const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};
function page(content: string, status = 200) {
  return new Response('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Рассылка Хан Зама</title><main><h1>Рассылка «Хан Зама»</h1>' + content + '</main></html>', { status, headers });
}
Deno.serve(async (request) => {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(token)) return page("Проверьте ссылку из письма.", 400);
  if (request.method === "GET") return page('<form method="post"><button>Отписаться от новостей и предложений</button></form>');
  if (request.method !== "POST") return page("Метод не поддерживается.", 405);
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const result = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/unsubscribe_newsletter", {
    method: "POST", headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ p_token: token }),
  });
  return result.ok ? page("Вы отписались от новостей. Служебные письма продолжат приходить.") : page("Попробуйте ещё раз позже.", 503);
});
