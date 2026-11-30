import { z } from "zod";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";

const money = z.number().int().nonnegative();
const partnerSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  accountName: z.string(),
  name: z.string(),
  code: z.string(),
  rateBps: z.number().int(),
  isActive: z.boolean(),
  createdAt: z.string(),
  whatsappPhone: z.string().nullable().optional(),
  referralCount: z.number().int(),
});
const monthSchema = z.object({
  partnerId: z.string(),
  month: z.string(),
  revenueKopeks: money,
  commissionKopeks: money,
  paymentCount: z.number().int(),
  paidAt: z.string().nullable(),
  payoutReference: z.string().nullable(),
});
const paymentSchema = z.object({
  id: z.string(),
  partnerId: z.string(),
  accountId: z.string(),
  accountName: z.string(),
  amountKopeks: money,
  commissionKopeks: money,
  rateBps: z.number().int(),
  paidOn: z.string(),
  reference: z.string(),
  voidedAt: z.string().nullable(),
});
const adminSchema = z.object({
  partners: z.array(partnerSchema),
  referrals: z.array(
    z.object({ accountId: z.string(), accountName: z.string(), partnerId: z.string(), createdAt: z.string() }),
  ),
  payments: z.array(paymentSchema),
  months: z.array(monthSchema),
});
const ownSchema = z.object({
  partner: partnerSchema
    .pick({ id: true, name: true, code: true, rateBps: true, isActive: true, referralCount: true })
    .nullable(),
  months: z.array(monthSchema),
});
export type ReferralPartner = z.infer<typeof partnerSchema>;
export type ReferralMonth = z.infer<typeof monthSchema>;
export type ReferralPayment = z.infer<typeof paymentSchema>;
export type AdminReferrals = z.infer<typeof adminSchema>;
export type OwnReferrals = z.infer<typeof ownSchema>;
export type PartnerInput = {
  accountId: string;
  name: string;
  code: string;
  rateBps: number;
  isActive: boolean;
  whatsappPhone: string | null;
};
export type PaymentInput = {
  accountId: string;
  amountKopeks: number;
  paidOn: string;
  reference: string;
  requestId: string;
};

function client() {
  const value = getSupabaseBrowserClient();
  if (!value) throw new Error("Учёт блогеров доступен после подключения к серверу.");
  return value;
}
function unwrap<T>(response: { data: T; error: unknown }) {
  if (response.error) throw response.error;
  return response.data;
}
export const referralRepository = {
  async searchAccounts(search: string) {
    return z
      .object({ total: z.number(), items: z.array(z.object({ id: z.string(), name: z.string() })) })
      .parse(unwrap(await client().rpc("admin_list_accounts", { p_search: search.trim(), p_limit: 100, p_offset: 0 })));
  },
  async getAdmin(): Promise<AdminReferrals> {
    return adminSchema.parse(unwrap(await client().rpc("admin_get_referrals")));
  },
  async getOwn(): Promise<OwnReferrals> {
    return ownSchema.parse(unwrap(await client().rpc("get_my_referrals")));
  },
  async savePartner(input: PartnerInput) {
    return partnerSchema.parse(
      unwrap(
        await client().rpc("admin_save_referral_partner", {
          p_account_id: input.accountId,
          p_name: input.name.trim(),
          p_code: input.code.trim().toLowerCase(),
          p_rate_bps: input.rateBps,
          p_is_active: input.isActive,
          p_whatsapp_phone: input.whatsappPhone,
        }),
      ),
    );
  },
  async recordPayment(input: PaymentInput) {
    unwrap(
      await client().rpc("admin_record_referral_payment", {
        p_account_id: input.accountId,
        p_amount_kopeks: input.amountKopeks,
        p_paid_on: input.paidOn,
        p_reference: input.reference.trim(),
        p_request_id: input.requestId,
      }),
    );
  },
  async voidPayment(paymentId: string, reason: string) {
    unwrap(await client().rpc("admin_void_referral_payment", { p_payment_id: paymentId, p_reason: reason.trim() }));
  },
  async settleMonth(partnerId: string, month: string, reference: string, expectedAmountKopeks: number) {
    unwrap(
      await client().rpc("admin_settle_referral_month", {
        p_partner_id: partnerId,
        p_month: month,
        p_reference: reference.trim(),
        p_expected_amount_kopeks: expectedAmountKopeks,
      }),
    );
  },
};

export function parseDecimal(value: string): number | null {
  const clean = value.trim().replace(",", ".");
  if (!/^\d+(?:\.\d{1,2})?$/.test(clean)) return null;
  const [whole, fraction = ""] = clean.split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(result) ? result : null;
}
export function referralLink(code: string) {
  const base = new URL(import.meta.env.BASE_URL, window.location.origin);
  base.searchParams.set("ref", code);
  return base.toString();
}
export function isStalePayout(error: unknown): boolean {
  return (
    !!error && typeof error === "object" && "message" in error && /payout amount changed/i.test(String(error.message))
  );
}
export function referralError(error: unknown): string {
  if (isStalePayout(error))
    return "Сумма вознаграждения изменилась. Отчёт обновлён: закройте окно, проверьте новую сумму и откройте подтверждение заново.";
  const message = error && typeof error === "object" && "message" in error ? String(error.message) : "";
  if (/mfa|aal2/i.test(message)) return "Подтвердите вход с MFA в администрации и повторите действие.";
  if (/settled|paid_month|month.*paid/i.test(message)) return "Месяц уже закрыт выплатой. Изменить его оплаты нельзя.";
  if (/current_month|future|month_not_closed|Closed month/i.test(message))
    return "Отметить выплату можно после окончания месяца.";
  if (/paused/i.test(message)) return "Приём оплат этого блогера приостановлен. Сначала возобновите его участие.";
  if (/predates/i.test(message)) return "Дата оплаты не может быть раньше регистрации приглашённого аккаунта.";
  if (/Invalid payment/i.test(message)) return "Проверьте сумму, дату (не позднее сегодняшней) и описание оплаты.";
  if (/duplicate|unique|23505|code.*exists/i.test(message))
    return "Этот код или документ оплаты уже используется. Проверьте данные.";
  if (/not_found|not.*referr|no.*referr/i.test(message))
    return "Приглашение не найдено. Обновите список и выберите аккаунт снова.";
  if (/forbidden|permission|unauthorized/i.test(message)) return "Нет доступа к этому действию.";
  if (error instanceof z.ZodError)
    return "Сервер вернул неполные данные. Обновите страницу или обратитесь в поддержку.";
  return "Не удалось выполнить действие. Проверьте соединение и повторите; повторная отправка оплаты не создаст дубликат.";
}
export const formatMoney = (kopeks: number) =>
  new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 2 }).format(kopeks / 100);
export const formatMonth = (month: string) =>
  new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month.slice(0, 10)}T12:00:00Z`),
  );
export function moscowDate(today = new Date()): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(today);
  return ["year", "month", "day"].map((type) => parts.find((part) => part.type === type)!.value).join("-");
}
export const isClosedMonth = (month: string, today = new Date()) => month.slice(0, 7) < moscowDate(today).slice(0, 7);
