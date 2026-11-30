import { isWhatsAppPhone, normalizeWhatsAppPhone } from "../../shared/lib/whatsappPhone";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, MessageCircle, Plus, RefreshCw, Search } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AppShell } from "../../app/layout/AppShell";
import { Button, ErrorState, Input, Modal, Panel } from "../../shared/ui";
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
type RenderAccountCreation = (actions: {
  onCreated: (account: AccountOption & { whatsappPhone?: string }) => void;
  onCancel: () => void;
}) => ReactNode;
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
function ShareLink({ code, partner }: { code: string; partner?: ReferralPartner }) {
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
      {partner?.whatsappPhone && isWhatsAppPhone(partner.whatsappPhone) && (
        <a
          className="btn btn-ghost"
          target="_blank"
          rel="noopener noreferrer"
          href={`https://wa.me/${partner.whatsappPhone.slice(1)}?text=${encodeURIComponent(`Ваша партнёрская ссылка KHANZAMA: ${url}`)}`}
        >
          <MessageCircle size={18} aria-hidden="true" /> Отправить в WhatsApp
        </a>
      )}
      {partner && !partner.whatsappPhone && (
        <p className="referral-muted">Укажите WhatsApp в условиях блогера, чтобы отправить ссылку.</p>
      )}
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

export function AdminReferralsPanel({
  accounts,
  renderAccountCreation,
}: {
  accounts: AccountOption[];
  renderAccountCreation?: RenderAccountCreation;
}) {
  const query = useQuery({ queryKey, queryFn: referralRepository.getAdmin });
  const [editing, setEditing] = useState<ReferralPartner | "new" | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [partnerSearch, setPartnerSearch] = useState("");
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [settlement, setSettlement] = useState<ReferralMonth | null>(null);
  const [voiding, setVoiding] = useState<ReferralPayment | null>(null);
  const [notice, setNotice] = useState("");
  if (query.isPending) return <p role="status">Загружаем блогеров и начисления…</p>;
  if (query.error || !query.data) return <Retry error={query.error} retry={() => void query.refetch()} />;
  const data = query.data;
  const selected = data.partners.find((partner) => partner.id === selectedId) ?? data.partners[0];
  const visiblePartners = data.partners.filter((partner) =>
    `${partner.name} ${partner.accountName}`.toLowerCase().includes(partnerSearch.trim().toLowerCase()),
  );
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
      {!editing && (
        <div className="referral-page-actions" role="group" aria-label="Действия с блогерами">
          <Button icon={<Plus size={18} aria-hidden="true" />} onClick={() => setEditing("new")}>
            Добавить блогера
          </Button>
          <Button
            variant="ghost"
            icon={<RefreshCw size={18} aria-hidden="true" />}
            aria-label="Обновить список блогеров"
            title="Обновить список блогеров"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <span>Обновить</span>
          </Button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {editing && (
        <PartnerForm
          key={editing === "new" ? "new" : editing.id}
          partner={editing === "new" ? null : editing}
          accounts={accounts}
          existing={data.partners}
          renderAccountCreation={renderAccountCreation}
          onClose={() => setEditing(null)}
          onDone={(partnerId) => {
            setSelectedId(partnerId);
            setPartnerSearch("");
            done("Условия блогера сохранены");
          }}
        />
      )}
      {editing ? null : data.partners.length === 0 ? (
        <Panel>
          <h2>Блогеры ещё не подключены</h2>
          <p>Выберите или создайте аккаунт и укажите процент. Личная ссылка появится после сохранения.</p>
        </Panel>
      ) : (
        <>
          {data.partners.length > 1 && (
            <section aria-label="Блогеры">
              <Field label="Найти блогера">
                <Input type="search" value={partnerSearch} onValueChange={setPartnerSearch} />
              </Field>
              <ul className="referral-partners">
                {visiblePartners.map((partner) => (
                  <li key={partner.id}>
                    <button
                      type="button"
                      className="referral-choice"
                      aria-pressed={partner.id === selected?.id}
                      onClick={() => setSelectedId(partner.id)}
                    >
                      <span>
                        <strong>{partner.name}</strong>
                        <small>{partner.accountName}</small>
                      </span>
                      <small>{partner.isActive ? `${partner.rateBps / 100}%` : "На паузе"}</small>
                    </button>
                  </li>
                ))}
              </ul>
              {!visiblePartners.length && <p>Блогеры не найдены.</p>}
            </section>
          )}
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
                <ShareLink key={selected.id} code={selected.code} partner={selected} />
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

function AccountChoices({
  label,
  choices,
  value,
  onChange,
  disabled,
}: {
  label: string;
  choices: AccountOption[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="referral-choices" role="group" aria-label={label}>
      {choices.map((account) => (
        <button
          key={account.id}
          type="button"
          className="referral-choice"
          disabled={disabled}
          aria-pressed={account.id === value}
          onClick={() => onChange(account.id)}
        >
          <strong>{account.name}</strong>
          {account.id === value && <Check size={17} aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

function PartnerForm({
  partner,
  accounts,
  existing,
  renderAccountCreation,
  onClose,
  onDone,
}: {
  partner: ReferralPartner | null;
  accounts: AccountOption[];
  existing: ReferralPartner[];
  renderAccountCreation?: RenderAccountCreation;
  onClose: () => void;
  onDone: (partnerId: string) => void;
}) {
  const queryClient = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  const [account, setAccount] = useState<AccountOption | null>(
    partner ? { id: partner.accountId, name: partner.accountName } : null,
  );
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [justCreated, setJustCreated] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [name, setName] = useState(partner?.name ?? "");
  const [code] = useState(() => partner?.code ?? `blog-${crypto.randomUUID().replaceAll("-", "")}`);
  const [rate, setRate] = useState(partner ? String(partner.rateBps / 100) : "");
  const [active, setActive] = useState(partner?.isActive ?? true);
  const [phone, setPhone] = useState(partner?.whatsappPhone ?? "");
  const whatsappPhone = normalizeWhatsAppPhone(phone);
  const phoneValid = !whatsappPhone || isWhatsAppPhone(whatsappPhone);
  const rateBps = parseDecimal(rate);
  useEffect(() => {
    heading.current?.focus();
  }, [creatingAccount, account]);
  const accountQuery = useQuery({
    queryKey: ["admin", "referral-account-search", search],
    queryFn: () => referralRepository.searchAccounts(search),
    enabled: !!search && !account,
  });
  const choices = (accountQuery.data?.items ?? accounts)
    .filter((item) => !existing.some((row) => row.accountId === item.id))
    .filter((item) => accountQuery.data || item.name.toLowerCase().includes(searchText.trim().toLowerCase()));
  const mutation = useMutation({
    mutationFn: () =>
      referralRepository.savePartner({
        accountId: account!.id,
        name,
        code,
        rateBps: rateBps!,
        isActive: active,
        whatsappPhone: whatsappPhone || (partner?.whatsappPhone ? "" : null),
      }),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey });
      onDone(saved.id);
    },
  });
  const canSave = !!account && !!name.trim() && rateBps !== null && rateBps <= 10000 && phoneValid;
  return (
    <Panel className="referral-editor">
      <h2 ref={heading} tabIndex={-1}>
        {partner ? "Условия блогера" : creatingAccount ? "Новый аккаунт блогера" : "Добавить блогера"}
      </h2>
      {creatingAccount && renderAccountCreation ? (
        renderAccountCreation({
          onCancel: () => {
            setCreatingAccount(false);
          },
          onCreated: (created) => {
            setAccount(created);
            setName(created.name);
            setPhone(created.whatsappPhone ?? "");
            setCreatingAccount(false);
            setJustCreated(true);
          },
        })
      ) : !account ? (
        <>
          <form
            className="referral-search"
            onSubmit={(event) => {
              event.preventDefault();
              setSearch(searchText.trim());
            }}
          >
            <Field label="Найти аккаунт">
              <Input
                type="search"
                value={searchText}
                onValueChange={(value) => {
                  setSearchText(value);
                  setSearch("");
                }}
              />
            </Field>
            <Button
              type="submit"
              variant="ghost"
              icon={<Search size={16} />}
              disabled={!searchText.trim() || accountQuery.isFetching}
            >
              Найти
            </Button>
          </form>
          <AccountChoices
            label="Аккаунты"
            choices={choices}
            value=""
            onChange={(id) => {
              const next = choices.find((item) => item.id === id);
              if (next) {
                setAccount(next);
                setName(next.name);
              }
            }}
          />
          {accountQuery.isFetching && <p role="status">Ищем аккаунты…</p>}
          {accountQuery.error && <p role="alert">Не удалось загрузить результаты. Повторите поиск.</p>}
          {!choices.length && !accountQuery.isFetching && <p>Подходящих аккаунтов нет.</p>}
          <div className="referral-form-actions">
            <Button variant="ghost" onClick={onClose}>
              Отмена
            </Button>
            {renderAccountCreation && (
              <Button
                icon={<Plus size={18} />}
                onClick={() => {
                  setCreatingAccount(true);
                }}
              >
                Создать аккаунт
              </Button>
            )}
          </div>
        </>
      ) : (
        <form
          className="referral-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave && !mutation.isPending) mutation.mutate();
          }}
        >
          {justCreated && <p role="status">Аккаунт создан. Укажите процент блогера.</p>}
          <div className="referral-selection">
            <strong>{account.name}</strong>
            {!partner && (
              <Button
                type="button"
                variant="ghost"
                disabled={mutation.isPending}
                onClick={() => {
                  setAccount(null);
                  setPhone("");
                  setJustCreated(false);
                }}
              >
                Сменить аккаунт
              </Button>
            )}
          </div>
          <div className="referral-fields">
            <Field label="Имя блогера">
              <Input required maxLength={120} value={name} onValueChange={setName} disabled={mutation.isPending} />
            </Field>
            <Field label="Вознаграждение, %">
              <Input required inputMode="decimal" value={rate} onValueChange={setRate} disabled={mutation.isPending} />
            </Field>
          </div>
          {rate && (rateBps === null || rateBps > 10000) && <p role="alert">Укажите процент от 0 до 100.</p>}
          <Field label={partner ? "WhatsApp" : "WhatsApp (если нужно указать другой номер)"}>
            <Input
              type="tel"
              autoComplete="tel"
              placeholder="+7 900 000-00-00"
              value={phone}
              onValueChange={setPhone}
              disabled={mutation.isPending}
              aria-invalid={!phoneValid}
            />
          </Field>
          {!phoneValid && <p role="alert">Укажите номер с кодом страны.</p>}
          <label className="referral-check">
            <input
              type="checkbox"
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
              disabled={mutation.isPending}
            />
            Принимать новые приглашения
          </label>
          {mutation.error && <p role="alert">{referralError(mutation.error)}</p>}
          <div className="referral-form-actions">
            <Button type="button" variant="ghost" onClick={onClose} disabled={mutation.isPending}>
              Отмена
            </Button>
            <Button type="submit" disabled={!canSave || mutation.isPending}>
              {mutation.isPending ? "Сохраняем…" : "Сохранить"}
            </Button>
          </div>
        </form>
      )}
    </Panel>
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
          if (mutation.isPending || !accountId || !amountKopeks) return;
          const input = submitted ?? { accountId, amountKopeks, paidOn, reference, requestId: crypto.randomUUID() };
          setSubmitted(input);
          mutation.mutate(input);
        }}
      >
        <AccountChoices
          label="Приглашённый аккаунт"
          value={accountId}
          disabled={!!submitted}
          onChange={setAccountId}
          choices={referrals.map((row) => ({ id: row.accountId, name: row.accountName }))}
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
