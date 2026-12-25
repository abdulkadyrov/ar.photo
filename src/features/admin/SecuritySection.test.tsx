import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SecuritySection } from "./SecuritySection";
vi.mock("../../shared/api/supabase", () => ({
  getSupabaseBrowserClient: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: "unit-fixture" } } }) },
  }),
}));
afterEach(() => vi.unstubAllGlobals());
it("hides unknown counts on failure and can retry the protected request", async () => {
  const counters = {
    signup: 8,
    recover: 1,
    login: 2,
    failed: 1,
    captcha: 2,
    blocked: 4,
    rest: 30,
    unavailable: 0,
    mail: 0,
  };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response("", { status: 403 }))
    .mockResolvedValueOnce(
      Response.json({
        at: Date.now(),
        since: Date.now(),
        registered: 3,
        day: counters,
        recent: counters,
        alerts: [],
        provider: "altcha",
      }),
    );
  vi.stubGlobal("fetch", fetcher);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SecuritySection />
    </QueryClientProvider>,
  );
  expect(screen.getByRole("status")).toBeTruthy();
  await screen.findByRole("alert");
  expect(screen.queryByRole("table")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
  expect(await screen.findByRole("table")).toBeTruthy();
  expect(screen.getByText("3")).toBeTruthy();
  expect(screen.getByText("Пороги оповещения не превышены.")).toBeTruthy();
  expect(fetcher).toHaveBeenLastCalledWith(
    "/ar.photo/security/summary",
    expect.objectContaining({ cache: "no-store", headers: { authorization: "Bearer unit-fixture" } }),
  );
});
