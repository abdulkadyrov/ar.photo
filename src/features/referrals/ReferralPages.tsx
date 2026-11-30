import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AppShell } from "../../app/layout/AppShell";
import { Button, ErrorState, Input, Modal, Panel, Select } from "../../shared/ui";
import { useAuth } from "../auth/authContext";
import {
  formatMoney,
  formatMonth,
  isClosedMonth,
  isStalePayout,
  moscowDate,
  parseDecimal,
  referralError,
  referralLink,
  referralRepository,
  type AdminReferrals,
  type PaymentInput,
  type ReferralMonth,
  type ReferralPartner,
  type ReferralPayment,
} from "./referralRepository";
import "./referrals.css";

type AccountOption = { id: string; name: string };
const queryKey = ["admin", "referrals"];
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="referral-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
function Retry({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorState text={referralError(error)} action={<Button onClick={retry}>Повторить</Button>} />;
}
function ShareLink({ code }: { code: string }) {
  const [notice, setNotice] = useState("");
  const url = referralLink(code);
  return (
    <div className="referral-share">
      <Field label="Реферальная ссылка">
        <input className="field-control" readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
      </Field>
      <Button
        variant="ghost"
        icon={<Copy size={18} />}
        onClick={() => {
          if (!navigator.clipboard?.writeText) {
            setNotice("Выделите ссылку и скопируйте вручную.");
            return;
          }
          void navigator.clipboard.writeText(url).then(
            () => setNotice("Ссылка скопирована"),
            () => setNotice("Выделите ссылку и скопируйте вручную."),
          );
        }}
      >
        Скопировать
      </Button>
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}

export function ReferralsRoute() {
  const auth = useAuth();
  const query = useQuery({ queryKey: ["referrals", "own", auth.session?.user.id], queryFn: referralRepository.getOwn });
  return (
    <AppShell title="Партнёрская программа" compactMobile>
      <div className="referral-page">
        {query.isPending ? (
          <p role="status">Загружаем данные партнёра…</p>
        ) : query.error ? (
          <Retry error={query.error} retry={() => void query.refetch()} />
        ) : !query.data?.partner ? (
          <Panel>
            <h2>Станьте партнёром KHANZAMA</h2>
            <p>Приглашайте новых пользователей по личной ссылке. Условия и процент вознаграждения согласуйте с нами.</p>
            <Link className="btn btn-primary" to="/support">
              Связаться с нами
            </Link>
          </Panel>
        ) : (
          <>
            <Panel>
              <h2>{query.data.partner.name}</h2>
              <p>
                {query.data.partner.isActive ? "Ссылка активна" : "Приём новых приглашений приостановлен"} ·
                Вознаграждение {query.data.partner.rateBps / 100}%
              </p>
              <ShareLink code={query.data.partner.code} />
              <dl className="referral-summary">
                <div>
                  <dt>Приглашённые аккаунты</dt>
                  <dd>{query.data.partner.referralCount}</dd>
                </div>
                <div>
                  <dt>Начислено</dt>
                  <dd>{formatMoney(query.data.months.reduce((sum, row) => sum + row.commissionKopeks, 0))}</dd>
                </div>
                <div>
                  <dt>Выплачено</dt>
                  <dd>
                    {formatMoney(
                      query.data.months.filter((row) => row.paidAt).reduce((sum, row) => sum + row.commissionKopeks, 0),
                    )}
                  </dd>
                </div>
              </dl>
            </Panel>
            <section>
              <h2>Вознаграждение по месяцам</h2>
              <p className="referral-muted">Оплаты подтверждаются вручную. Выплаты учитываются по завершении месяца.</p>
              <MonthList months={query.data.months} />
            </section>
            <p className="referral-muted">
              Ваш пакет для создания AR-фото действует отдельно. <Link to="/settings/subscription">Мой пакет</Link>
            </p>
          </>
        )}
      </div>
    </AppShell>
  );
}

export function AdminReferralsPanel({ accounts }: { accounts: AccountOption[] }) {
  const query = useQuery({ queryKey, queryFn: referralRepository.getAdmin });
  const [editing, setEditing] = useState<ReferralPartner | "new" | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [settlement, setSettlement] = useState<ReferralMonth | null>(null);
  const [voiding, setVoiding] = useState<ReferralPayment | null>(null);
  const [notice, setNotice] = useState("");
  if (query.isPending) return <p role="status">Загружаем блогеров и начисления…</p>;
  if (query.error || !query.data) return <Retry error={query.error} retry={() => void query.refetch()} />;
  const data = query.data;
  const selected = data.partners.find((partner) => partner.id === selectedId) ?? data.partners[0];
  const referrals = data.referrals.filter((row) => row.partnerId === selected?.id);
  const months = data.months.filter((row) => row.partnerId === selected?.id);
  const payments = data.payments.filter((row) => row.partnerId === selected?.id);
  const done = (message: string) => {
    setNotice(message);
    setEditing(null);
    setPaymentOpen(false);
    setSettlement(null);
    setVoiding(null);
  };
  return (
    <div className="referral-page">
      <div className="referral-toolbar">
        <p>Личные ссылки, подтверждённые оплаты и ежемесячные выплаты.</p>
        <Button icon={<Plus size={18} />} onClick={() => setEditing("new")}>
          Добавить блогера
        </Button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {data.partners.length === 0 ? (
        <Panel>
          <h2>Блогеры ещё не подключены</h2>
          <p>
            Выберите существующий аккаунт, задайте код ссылки и согласованный процент. Пакет блогера остаётся отдельным.
          </p>
        </Panel>
      ) : (
        <>
          <Select
            label="Блогер"
            value={selected?.id ?? ""}
            onChange={(event) => setSelectedId(event.target.value)}
            options={data.partners.map((partner) => ({
              value: partner.id,
              label: `${partner.name}${partner.isActive ? "" : " · приостановлен"}`,
            }))}
          />
          {selected && (
            <>
              <Panel>
                <div className="referral-toolbar">
                  <div>
                    <h2>{selected.name}</h2>
                    <p>
                      {selected.accountName} · {selected.rateBps / 100}% ·{" "}
                      {selected.isActive ? "Активен" : "Приостановлен"}
                    </p>
                  </div>
                  <Button variant="ghost" onClick={() => setEditing(selected)}>
                    Изменить условия
                  </Button>
                </div>
                <ShareLink code={selected.code} />
                <p>
                  Приглашено аккаунтов: <strong>{selected.referralCount}</strong>
                </p>
              </Panel>
              <section>
                <div className="referral-toolbar">
                  <h2>Оплаты приглашённых</h2>
                  <Button disabled={!referrals.length} onClick={() => setPaymentOpen(true)}>
                    Учесть оплату
                  </Button>
                </div>
                <p className="referral-muted">
                  Записывайте только полученные оплаты. Запись начисляет вознаграждение; пакет аккаунта назначается
                  отдельно в разделе «Подписки».
                </p>
                {!referrals.length ? (
                  <p>Приглашённых аккаунтов пока нет.</p>
                ) : (
                  <details>
                    <summary>Приглашённые аккаунты ({referrals.length})</summary>
                    <ul className="referral-invited">
                      {referrals.map((row) => (
                        <li key={row.accountId}>{row.accountName}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {payments.length === 0 ? (
                  <p>Подтверждённых оплат пока нет.</p>
                ) : (
                  <ul className="referral-rows">
                    {payments.map((payment) => (
                      <li key={payment.id}>
                        <div>
                          <strong>{payment.accountName}</strong>
                          <span>
                            {new Date(`${payment.paidOn.slice(0, 10)}T12:00:00Z`).toLocaleDateString("ru-RU")} ·{" "}
                            {payment.reference}
                          </span>
                          <span>
                            {formatMoney(payment.amountKopeks)} · вознаграждение {formatMoney(payment.commissionKopeks)}{" "}
                            ({payment.rateBps / 100}%)
                          </span>
                        </div>
                        {payment.voidedAt ? (
                          <span>Отменена</span>
                        ) : (
                          <Button
                            variant="quiet"
                            disabled={months.some(
                              (row) => row.month.slice(0, 7) === payment.paidOn.slice(0, 7) && !!row.paidAt,
                            )}
                            onClick={() => setVoiding(payment)}
                          >
                            Отменить запись
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section>
                <h2>Выплаты по месяцам</h2>
                <p className="referral-muted">
                  Сначала переведите вознаграждение блогеру, затем отметьте выплату здесь. Эта кнопка не переводит
                  деньги.
                </p>
                <MonthList months={months} onSettle={setSettlement} />
              </section>
            </>
          )}
        </>
      )}
      {editing && (
        <PartnerForm
          key={editing === "new" ? "new" : editing.id}
          partner={editing === "new" ? null : editing}
          accounts={accounts}
          existing={data.partners}
          onClose={() => setEditing(null)}
          onDone={() => done("Условия блогера сохранены")}
        />
      )}
      {paymentOpen && selected && (
        <PaymentForm referrals={referrals} onClose={() => setPaymentOpen(false)} onDone={() => done("Оплата учтена")} />
      )}
      {settlement && (
        <RecordConfirmation
          title={`Выплата за ${formatMonth(settlement.month)}`}
          description={`Подтвердите, что ${formatMoney(settlement.commissionKopeks)} уже переведены блогеру. После закрытия месяца его оплаты нельзя менять.`}
          label="Номер или описание перевода"
          action="Отметить выплаченной"
          onClose={() => setSettlement(null)}
          submit={(reference) =>
            referralRepository.settleMonth(
              settlement.partnerId,
              settlement.month,
              reference,
              settlement.commissionKopeks,
            )
          }
          onDone={() => done("Выплата отмечена")}
        />
      )}
      {voiding && (
        <RecordConfirmation
          title="Отменить запись оплаты?"
          description={`Оплата ${formatMoney(voiding.amountKopeks)} и вознаграждение ${formatMoney(voiding.commissionKopeks)} будут исключены из расчёта. Запись останется в истории.`}
          label="Причина отмены"
          action="Отменить запись"
          onClose={() => setVoiding(null)}
          submit={(reason) => referralRepository.voidPayment(voiding.id, reason)}
          onDone={() => done("Запись оплаты отменена")}
        />
      )}
    </div>
  );
}

function MonthList({ months, onSettle }: { months: ReferralMonth[]; onSettle?: (month: ReferralMonth) => void }) {
  if (!months.length) return <p>Начислений пока нет.</p>;
  return (
    <ul className="referral-rows">
      {months.map((row) => (
        <li key={`${row.partnerId}:${row.month}`}>
          <div>
            <strong>{formatMonth(row.month)}</strong>
            <span>
              Оплаты: {formatMoney(row.revenueKopeks)} · {row.paymentCount} шт.
            </span>
            <span>
              Вознаграждение: <strong>{formatMoney(row.commissionKopeks)}</strong>
            </span>
            <span>
              {row.paidAt
                ? `Выплачено ${new Date(row.paidAt).toLocaleDateString("ru-RU")}`
                : isClosedMonth(row.month)
                  ? "Ожидает выплаты"
                  : "Месяц ещё открыт"}
            </span>
            {row.payoutReference && onSettle && <span>{row.payoutReference}</span>}
          </div>
          {onSettle && !row.paidAt && isClosedMonth(row.month) && row.commissionKopeks > 0 && (
            <Button variant="ghost" onClick={() => onSettle(row)}>
              Отметить выплату
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function PartnerForm({
  partner,
  accounts,
  existing,
  onClose,
  onDone,
}: {
  partner: ReferralPartner | null;
  accounts: AccountOption[];
  existing: ReferralPartner[];
  onClose: () => void;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [accountId, setAccountId] = useState(partner?.accountId ?? "");
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState<string | null>(null);
  const accountQuery = useQuery({
    queryKey: ["admin", "referral-account-search", search],
    queryFn: () => referralRepository.searchAccounts(search ?? ""),
    enabled: search !== null,
  });
  const choices = partner
    ? [{ id: partner.accountId, name: partner.accountName }]
    : (accountQuery.data?.items ?? accounts);
  const [name, setName] = useState(partner?.name ?? "");
  const [code, setCode] = useState(partner?.code ?? "");
  const [rate, setRate] = useState(partner ? String(partner.rateBps / 100) : "");
  const [active, setActive] = useState(partner?.isActive ?? true);
  const rateBps = parseDecimal(rate);
  const mutation = useMutation({
    mutationFn: () => referralRepository.savePartner({ accountId, name, code, rateBps: rateBps!, isActive: active }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      onDone();
    },
  });
  return (
    <Modal
      open
      title={partner ? "Условия блогера" : "Добавить блогера"}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
    >
      <form
        className="referral-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!mutation.isPending && rateBps !== null && rateBps <= 10000) mutation.mutate();
        }}
      >
        {!partner && (
          <div className="referral-account-search">
            <Field label="Найти аккаунт">
              <Input value={searchText} onValueChange={setSearchText} />
            </Field>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setAccountId("");
                setSearch(searchText);
              }}
            >
              Найти
            </Button>
            {accountQuery.isFetching && <p role="status">Ищем аккаунты…</p>}
            {accountQuery.error && <p role="alert">Не удалось найти аккаунты. Повторите поиск.</p>}
            {accountQuery.data && accountQuery.data.total > 100 && (
              <p>Показаны первые 100 аккаунтов. Уточните название.</p>
            )}
          </div>
        )}
        <Select
          label="Аккаунт блогера"
          required
          disabled={!!partner || mutation.isPending}
          value={accountId}
          onChange={(event) => setAccountId(event.target.value)}
          options={[
            { value: "", label: "Выберите аккаунт" },
            ...choices
              .filter(
                (account) => account.id === partner?.accountId || !existing.some((row) => row.accountId === account.id),
              )
              .map((account) => ({ value: account.id, label: account.name })),
          ]}
        />
        <Field label="Имя блогера">
          <Input required maxLength={120} value={name} onValueChange={setName} disabled={mutation.isPending} />
        </Field>
        <Field label="Код личной ссылки">
          <Input
            required
            pattern="[a-z0-9](?:[a-z0-9_]|-){2,39}"
            minLength={3}
            maxLength={40}
            value={code}
            onValueChange={(value) => setCode(value.toLowerCase())}
            disabled={!!partner || mutation.isPending}
            autoCapitalize="none"
            autoComplete="off"
          />
        </Field>
        <p className="referral-muted">
          3–40 символов: латинские буквы, цифры, дефис или подчёркивание. После создания код сохраняется.
        </p>
        <Field label="Вознаграждение, %">
          <Input required inputMode="decimal" value={rate} onValueChange={setRate} disabled={mutation.isPending} />
        </Field>
        {rate && (rateBps === null || rateBps > 10000) && (
          <p role="alert">Укажите процент от 0 до 100, до двух знаков после запятой.</p>
        )}
        <label className="referral-check">
          <input
            type="checkbox"
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
            disabled={mutation.isPending}
          />
          Принимать новых приглашённых
        </label>
        <p className="referral-muted">
          Новый процент применяется к следующим учтённым оплатам. Уже начисленные суммы сохраняются.
        </p>
        {mutation.error && <p role="alert">{referralError(mutation.error)}</p>}
        <div className="referral-toolbar">
          <Button type="button" variant="ghost" onClick={onClose} disabled={mutation.isPending}>
            Отмена
          </Button>
          <Button type="submit" disabled={mutation.isPending || rateBps === null || rateBps > 10000 || !accountId}>
            {mutation.isPending ? "Сохраняем…" : "Сохранить"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function PaymentForm({
  referrals,
  onClose,
  onDone,
}: {
  referrals: AdminReferrals["referrals"];
  onClose: () => void;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [accountId, setAccountId] = useState("");
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(moscowDate());
  const [reference, setReference] = useState("");
  // Retain both payload and id on an uncertain failure: retry must never double-count a payment.
  const [submitted, setSubmitted] = useState<PaymentInput | null>(null);
  const amountKopeks = parseDecimal(amount);
  const mutation = useMutation({
    mutationFn: (input: PaymentInput) => referralRepository.recordPayment(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      onDone();
    },
  });
  return (
    <Modal
      open
      title="Учесть полученную оплату"
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
    >
      <form
        className="referral-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (mutation.isPending || !amountKopeks) return;
          const input = submitted ?? { accountId, amountKopeks, paidOn, reference, requestId: crypto.randomUUID() };
          setSubmitted(input);
          mutation.mutate(input);
        }}
      >
        <Select
          required
          label="Приглашённый аккаунт"
          value={accountId}
          disabled={!!submitted}
          onChange={(event) => setAccountId(event.target.value)}
          options={[
            { value: "", label: "Выберите аккаунт" },
            ...referrals.map((row) => ({ value: row.accountId, label: row.accountName })),
          ]}
        />
        <Field label="Получено, ₽">
          <Input required inputMode="decimal" value={amount} onValueChange={setAmount} disabled={!!submitted} />
        </Field>
        <Field label="Дата оплаты">
          <Input required type="date" value={paidOn} onValueChange={setPaidOn} disabled={!!submitted} />
        </Field>
        <Field label="Номер или описание оплаты">
          <Input required maxLength={120} value={reference} onValueChange={setReference} disabled={!!submitted} />
        </Field>
        {mutation.error && (
          <p role="alert">
            {referralError(mutation.error)} Чтобы исправить данные, закройте форму и проверьте список оплат.
          </p>
        )}
        <div className="referral-toolbar">
          <Button type="button" variant="ghost" disabled={mutation.isPending} onClick={onClose}>
            Закрыть
          </Button>
          <Button type="submit" disabled={mutation.isPending || !accountId || !amountKopeks || !reference.trim()}>
            {mutation.isPending ? "Сохраняем…" : submitted ? "Повторить отправку" : "Подтвердить оплату"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function RecordConfirmation({
  title,
  description,
  label,
  action,
  submit,
  onClose,
  onDone,
}: {
  title: string;
  description: string;
  label: string;
  action: string;
  submit: (reference: string) => Promise<void>;
  onClose: () => void;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [reference, setReference] = useState("");
  const mutation = useMutation({
    mutationFn: () => submit(reference),
    onError: async (error) => {
      if (isStalePayout(error)) await queryClient.invalidateQueries({ queryKey });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      onDone();
    },
  });
  return (
    <Modal
      open
      title={title}
      description={description}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
    >
      <form
        className="referral-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!mutation.isPending && !isStalePayout(mutation.error) && reference.trim()) mutation.mutate();
        }}
      >
        <Field label={label}>
          <Input
            required
            minLength={3}
            maxLength={120}
            value={reference}
            onValueChange={setReference}
            disabled={mutation.isPending}
          />
        </Field>
        {mutation.error && <p role="alert">{referralError(mutation.error)}</p>}
        <div className="referral-toolbar">
          <Button type="button" variant="ghost" disabled={mutation.isPending} onClick={onClose}>
            Назад
          </Button>
          <Button
            type="submit"
            disabled={mutation.isPending || isStalePayout(mutation.error) || reference.trim().length < 3}
          >
            {mutation.isPending ? "Сохраняем…" : action}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
