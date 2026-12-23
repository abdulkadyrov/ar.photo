import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PostcardBuyerRoute } from "./PostcardBuyerPage";
import { devicePostcard, setDevicePostcard } from "./devicePostcard";
import { PostcardBuyerApi, type BuyerSnapshot } from "./postcardBuyerApi";

const printed = "1".repeat(32);
const personal = "2".repeat(32);
function snapshot(publicToken: string): BuyerSnapshot {
  return {
    card: {
      publicToken,
      templateCode: "love-moon",
      title: "Test",
      state: publicToken === printed ? "published" : "available",
      mode: "frame",
      frame: { x: 0, y: 0, width: 1, height: 1 },
      publicSlug: publicToken === printed ? "a".repeat(36) : null,
    },
    owned: false,
    limits: { maxVideoBytes: 100, maxVideoSeconds: 30 },
  };
}
function open(token: string, hash = "") {
  return render(
    <MemoryRouter initialEntries={["/card/" + token + hash]}>
      <Routes>
        <Route path="/card/:publicToken" element={<PostcardBuyerRoute />} />
        <Route path="/ar/:slug" element={<p>Original viewer</p>} />
      </Routes>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(PostcardBuyerApi.prototype, "lookup").mockImplementation(async (token) => snapshot(token));
});
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});
it("requires confirmation, resolves just this print and lets the user undo the choice", async () => {
  const view = open(personal, "#pair=" + printed);
  expect(devicePostcard(printed)).toBe(printed);
  expect(PostcardBuyerApi.prototype.lookup).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Привязать в этом браузере"));
  await screen.findByText("Открыть мою открытку");
  expect(devicePostcard(printed)).toBe(personal);
  expect(devicePostcard("3".repeat(32))).toBe("3".repeat(32));
  view.unmount();
  const scan = open(printed);
  await screen.findByLabelText("Код с вкладыша");
  expect(PostcardBuyerApi.prototype.lookup).toHaveBeenLastCalledWith(personal, null, expect.any(AbortSignal));
  scan.unmount();
  const settings = open(personal, "#pair=" + printed);
  fireEvent.click(screen.getByText("Отключить привязку"));
  await waitFor(() => expect(devicePostcard(printed)).toBe(printed));
  settings.unmount();
  open(printed);
  await screen.findByText("Original viewer");
});
it("does not remap a private edit link", async () => {
  setDevicePostcard(printed, personal, true);
  open(printed, "#edit=" + "f".repeat(64));
  await screen.findByText("Original viewer");
  expect(PostcardBuyerApi.prototype.lookup).toHaveBeenCalledWith(printed, null, expect.any(AbortSignal));
});
it("rejects a different template and never changes the original", async () => {
  vi.mocked(PostcardBuyerApi.prototype.lookup).mockImplementation(async (token) => {
    const value = snapshot(token);
    if (token === personal) value.card.templateCode = "eid";
    return value;
  });
  open(personal, "#pair=" + printed);
  fireEvent.click(screen.getByText("Привязать в этом браузере"));
  await screen.findByRole("alert");
  expect(devicePostcard(printed)).toBe(printed);
});
it("rejects malformed or unreadable preferences", () => {
  expect(() => setDevicePostcard(printed, "https://invalid.test", true)).toThrow();
  expect(() => setDevicePostcard(printed, printed, true)).toThrow();
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw Error();
  });
  expect(devicePostcard(printed)).toBe(printed);
  expect(() => setDevicePostcard(printed, personal, true)).toThrow();
});
