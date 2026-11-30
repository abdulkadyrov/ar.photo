import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminReferralsPanel } from "./ReferralPages";
import { isClosedMonth, parseDecimal, referralRepository, type AdminReferrals } from "./referralRepository";

vi.mock("../../app/layout/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
const partner = {
  id: "partner",
  accountId: "owner",
  accountName: "Автор",
  name: "Блогер",
  code: "blogger",
  rateBps: 1500,
  isActive: true,
  createdAt: "2026-01-01",
  referralCount: 1,
};
const empty: AdminReferrals = { partners: [], referrals: [], payments: [], months: [] };
function mount(
  data: AdminReferrals,
  renderAccountCreation?: React.ComponentProps<typeof AdminReferralsPanel>["renderAccountCreation"],
) {
  vi.spyOn(referralRepository, "getAdmin").mockResolvedValue(data);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AdminReferralsPanel accounts={[{ id: "owner", name: "Автор" }]} renderAccountCreation={renderAccountCreation} />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
beforeEach(() => {
  vi.spyOn(referralRepository, "searchAccounts").mockResolvedValue({ items: [], total: 0 });
});
describe("referral bookkeeping", () => {
  it("parses currency precisely and rejects ambiguous, negative and overflow amounts", () => {
    expect(parseDecimal("12,34")).toBe(1234);
    expect(parseDecimal("1.01")).toBe(101);
    expect(parseDecimal("0")).toBe(0);
    for (const value of ["1.001", "-1", "1e3", "", "1 000", "9007199254740992"]) expect(parseDecimal(value)).toBeNull();
  });
  it("only offers payout for completed months", () => {
    const now = new Date(2026, 0, 15);
    expect(isClosedMonth("2025-12-01", now)).toBe(true);
    expect(isClosedMonth("2026-01-01", now)).toBe(false);
    expect(isClosedMonth("2026-02-01", now)).toBe(false);
  });
  it("shows honest empty state and requires an explicit commission", async () => {
    mount(empty);
    await screen.findByText("Блогеры ещё не подключены");
    fireEvent.click(screen.getByRole("button", { name: "Добавить блогера" }));
    fireEvent.click(screen.getByRole("button", { name: "Автор" }));
    expect(screen.getByRole("button", { name: "Сохранить" })).toBeDisabled();
    expect(screen.getByLabelText("Вознаграждение, %")).toHaveValue("");
    expect(screen.queryByLabelText("Код личной ссылки")).not.toBeInTheDocument();
    const save = vi.spyOn(referralRepository, "savePartner").mockResolvedValue(partner);
    fireEvent.change(screen.getByLabelText("Вознаграждение, %"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: "owner",
          rateBps: 1500,
          code: expect.stringMatching(/^blog-[a-f0-9]{32}$/),
          whatsappPhone: null,
        }),
      ),
    );
  });
  it("continues with the newly created account even before the account list refreshes", async () => {
    const save = vi.spyOn(referralRepository, "savePartner").mockResolvedValue(partner);
    mount(empty, ({ onCreated }) => (
      <button onClick={() => onCreated({ id: "new-account", name: "Новый автор", whatsappPhone: "+79000000000" })}>
        Завершить создание
      </button>
    ));
    fireEvent.click(await screen.findByRole("button", { name: "Добавить блогера" }));
    fireEvent.click(screen.getByRole("button", { name: "Создать аккаунт" }));
    fireEvent.click(screen.getByRole("button", { name: "Завершить создание" }));
    expect(screen.getByLabelText("Имя блогера")).toHaveValue("Новый автор");
    fireEvent.change(screen.getByLabelText("Вознаграждение, %"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: "new-account",
          whatsappPhone: "+79000000000",
          rateBps: 1500,
        }),
      ),
    );
  });
  it("retries uncertain payment with the same key and locked original payload", async () => {
    const record = vi
      .spyOn(referralRepository, "recordPayment")
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(undefined);
    mount({
      ...empty,
      partners: [partner],
      referrals: [{ accountId: "buyer", accountName: "Покупатель", partnerId: "partner", createdAt: "2026-01-01" }],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Учесть оплату" }));
    fireEvent.click(screen.getByRole("button", { name: "Покупатель" }));
    fireEvent.change(screen.getByLabelText("Получено, ₽"), { target: { value: "1200,50" } });
    fireEvent.change(screen.getByLabelText("Номер или описание оплаты"), { target: { value: "Перевод 42" } });
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить оплату" }));
    await screen.findByRole("button", { name: "Повторить отправку" });
    expect(screen.getByLabelText("Получено, ₽")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Повторить отправку" }));
    await waitFor(() => expect(record).toHaveBeenCalledTimes(2));
    expect(record.mock.calls[1][0]).toEqual(record.mock.calls[0][0]);
    expect(record.mock.calls[0][0]).toMatchObject({ amountKopeks: 120050, accountId: "buyer" });
  });
  it("opens the saved recipient chat with the personal link", async () => {
    mount({ ...empty, partners: [{ ...partner, whatsappPhone: "+79000000000" }] });
    const link = await screen.findByRole("link", { name: "Отправить в WhatsApp" });
    const url = new URL(link.getAttribute("href")!);
    expect(url.origin + url.pathname).toBe("https://wa.me/79000000000");
    expect(url.searchParams.get("text")).toContain("?ref=blogger");
  });
  it("uses Moscow calendar when deciding whether a month is closed", () => {
    expect(isClosedMonth("2026-01-01", new Date("2026-01-31T21:00:00Z"))).toBe(true);
    expect(isClosedMonth("2026-01-01", new Date("2026-01-31T20:59:59Z"))).toBe(false);
  });
  it("guards the confirmed payout amount and requires a fresh confirmation after it changes", async () => {
    const settle = vi
      .spyOn(referralRepository, "settleMonth")
      .mockRejectedValue(new Error("Referral payout amount changed; refresh and review again"));
    mount({
      ...empty,
      partners: [partner],
      months: [
        {
          partnerId: "partner",
          month: "2025-10-01",
          revenueKopeks: 10000,
          commissionKopeks: 1500,
          paymentCount: 1,
          paidAt: null,
          payoutReference: null,
        },
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Отметить выплату" }));
    fireEvent.change(screen.getByLabelText("Номер или описание перевода"), { target: { value: "Перевод 7" } });
    fireEvent.click(screen.getByRole("button", { name: "Отметить выплаченной" }));
    await screen.findByRole("alert");
    expect(settle).toHaveBeenCalledWith("partner", "2025-10-01", "Перевод 7", 1500);
    expect(screen.getByRole("button", { name: "Отметить выплаченной" })).toBeDisabled();
    await waitFor(() => expect(referralRepository.getAdmin).toHaveBeenCalledTimes(2));
  });
  it("never offers cancellation for a payment in a settled month", async () => {
    mount({
      ...empty,
      partners: [partner],
      payments: [
        {
          id: "payment",
          partnerId: "partner",
          accountId: "buyer",
          accountName: "Покупатель",
          amountKopeks: 10000,
          commissionKopeks: 1500,
          rateBps: 1500,
          paidOn: "2025-10-15",
          reference: "42",
          voidedAt: null,
        },
      ],
      months: [
        {
          partnerId: "partner",
          month: "2025-10-01",
          revenueKopeks: 10000,
          commissionKopeks: 1500,
          paymentCount: 1,
          paidAt: "2025-11-01T12:00:00Z",
          payoutReference: "Перевод",
        },
      ],
    });
    expect(await screen.findByRole("button", { name: "Отменить запись" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Отметить выплату" })).not.toBeInTheDocument();
  });
});
