import { useQuery } from "@tanstack/react-query";
import { ShieldCheck, RefreshCw, ShieldAlert, UserPlus, KeyRound } from "lucide-react";
import { z } from "zod";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { Button } from "../../shared/ui";

const count = z.number().int().nonnegative();
const labels = {
  signup: "Попытки регистрации",
  recover: "Восстановление пароля",
  login: "Входы по паролю",
  failed: "Неудачные входы",
  captcha: "Отклонено проверкой от спама",
  blocked: "Ограничено запросов (429)",
  rest: "Запросы к данным",
  unavailable: "Ошибки сервиса",
  mail: "Другие запросы писем",
};
const keys = Object.keys(labels) as Array<keyof typeof labels>;
const counters = z.record(z.enum(keys), count);
const summary = z.object({
  since: count,
  at: count,
  registered: count,
  day: counters,
  recent: counters,
  provider: z.enum(["turnstile", "altcha"]),
  alerts: z.array(z.object({ minute: count, key: z.enum(keys), count })),
});
const when = (ms: number) =>
  new Date(ms).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
export function SecuritySection() {
  const client = getSupabaseBrowserClient();
  const query = useQuery({
    queryKey: ["admin", "security"],
    enabled: Boolean(client),
    retry: false,
    refetchInterval: 60000,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const token = (await client?.auth.getSession())?.data.session?.access_token;
      if (!token) throw Error();
      const response = await fetch("/ar.photo/security/summary", {
        signal,
        redirect: "error",
        cache: "no-store",
        headers: { authorization: "Bearer " + token },
      });
      if (!response.ok) throw Error();
      return summary.parse(await response.json());
    },
  });
  const data = query.isError ? undefined : query.data;
  return (
    <section className="admin-page">
      <header className="admin-section-heading admin-page-heading">
        <div>
          <h1>Безопасность</h1>
        </div>
        {client && (
          <Button
            className="admin-refresh-button"
            variant="quiet"
            icon={<RefreshCw size={17} />}
            aria-label="Обновить показатели"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Обновить
          </Button>
        )}
      </header>
      {!client ? (
        <p className="admin-surface">В деморежиме данные сервера недоступны.</p>
      ) : query.isError ? (
        <div role="alert" className="admin-surface">
          Показатели недоступны. Проверьте подключение и доступ администратора.{" "}
          <Button variant="quiet" onClick={() => void query.refetch()}>
            Повторить
          </Button>
        </div>
      ) : !data ? (
        <p role="status">Загружаем показатели…</p>
      ) : (
        <>
          <div className="admin-stats">
            {(
              [
                ["Новые пользователи", data.registered, UserPlus],
                ["Неудачные входы", data.day.failed, KeyRound],
                ["Проверка отклонила", data.day.captcha, ShieldCheck],
                ["Ограничено запросов", data.day.blocked, ShieldAlert],
              ] as const
            ).map(([label, value, Icon]) => (
              <div className="admin-stat" key={label}>
                <span className="admin-stat-label">
                  <Icon aria-hidden size={16} />
                  {label}
                </span>
                <strong>{value.toLocaleString("ru-RU")}</strong>
                <small>За последние сутки</small>
              </div>
            ))}
          </div>
          <div className="admin-surface">
            <div className="admin-section-heading">
              <div>
                <h2>Запросы за сутки</h2>
                <p>
                  Обновлено {when(data.at)}.{" "}
                  {data.at - data.since < 86400000 ? "Счётчики работают с " + when(data.since) + "." : ""}
                </p>
              </div>
            </div>
            <table className="security-counts">
              <thead>
                <tr>
                  <th scope="col">Событие</th>
                  <th scope="col">5 мин</th>
                  <th scope="col">24 ч</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((key) => (
                  <tr key={key}>
                    <th scope="row">{labels[key]}</th>
                    <td>{data.recent[key].toLocaleString("ru-RU")}</td>
                    <td>{data.day[key].toLocaleString("ru-RU")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="admin-footnote mt-3">
              Новые пользователи учитываются по созданным записям за 24 часа. Повторные запросы считаются отдельно.
            </p>
          </div>
          <div className="admin-surface">
            <div className="admin-section-heading">
              <h2>Всплески за сутки</h2>
            </div>
            {data.alerts.length ? (
              <ul>
                {data.alerts.map((a) => (
                  <li className="py-2" key={a.minute + a.key}>
                    {when(a.minute * 60000)} · {labels[a.key]} — {a.count} за 5 минут
                  </li>
                ))}
              </ul>
            ) : (
              <p>Пороги оповещения не превышены.</p>
            )}
            <p className="admin-footnote mt-3">
              Регистрацию и восстановление защищает {data.provider === "turnstile" ? "Cloudflare Turnstile" : "ALTCHA"}.
              При открытии AR по QR проверка не запускается.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
