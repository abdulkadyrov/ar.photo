import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
const doubles = vi.hoisted(() => ({
  session: null as null | { user: { id: string } },
  load: vi.fn(),
  save: vi.fn(),
  clear: vi.fn(),
  status: vi.fn(),
}));
vi.mock("../auth/authContext", () => ({
  useAuth: () => ({ session: doubles.session, status: doubles.session ? "authenticated" : "unauthenticated" }),
}));
vi.mock("./trialDraft", () => ({
  loadTrialDraft: doubles.load,
  saveTrialDraft: doubles.save,
  clearTrialDraft: doubles.clear,
  validateTrialFile: vi.fn(),
}));
vi.mock("./trialStatus", () => ({ getTrialStatus: doubles.status }));
vi.mock("../catalog/catalogRepository", () => ({
  getCatalogRepository: () => ({ getWorkspace: async () => ({ accountId: "account-a" }) }),
}));
vi.mock("../ar-items/arItemRepository", () => ({
  getArItemRepository: () => ({ getItem: async () => ({ id: "item-a", status: "published" }) }),
}));
vi.mock("../quick-start/quickStartRepository", () => ({ getPendingQuickStart: () => null }));
vi.mock("../media/MediaPairEditor", () => ({ MediaPairEditor: () => null }));
vi.mock("../quick-start/QuickStartPage", () => ({
  MediaPicker: ({ kind, onPick }: { kind: string; onPick: (file?: File) => void }) => (
    <input aria-label={kind} type="file" onChange={(event) => onPick(event.target.files?.[0])} />
  ),
  QuickCreatePage: () => <div>Trial creator</div>,
}));
import { TrialStartPage } from "./TrialStartPage";
function Destination() {
  const location = useLocation();
  return <p>{location.pathname + location.search}</p>;
}
function setup() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/try"]}>
        <Routes>
          <Route path="/try" element={<TrialStartPage />} />
          <Route path="*" element={<Destination />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  doubles.session = null;
  doubles.load.mockResolvedValue(null);
  doubles.save.mockResolvedValue(undefined);
  doubles.clear.mockResolvedValue(undefined);
  doubles.status.mockResolvedValue({ eligible: true, isDemo: true, itemId: null, expired: false, upgraded: false });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:trial-test");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
});
const photo = () => new File(["photo"], "photo.jpg", { type: "image/jpeg" });
const video = () => new File(["video"], "video.mp4", { type: "video/mp4" });

describe("public trial handoff", () => {
  it("saves actual files before navigating to registration with a return destination", async () => {
    setup();
    await screen.findByRole("heading", { name: "Оживите своё фото" });
    fireEvent.change(screen.getByLabelText("marker"), { target: { files: [photo()] } });
    fireEvent.change(screen.getByLabelText("video"), { target: { files: [video()] } });
    fireEvent.click(screen.getByRole("button", { name: "Создать аккаунт и продолжить" }));
    await screen.findByText("/register?next=%2Ftry");
    expect(doubles.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ markerFile: expect.any(File), videoFile: expect.any(File) }),
    );
  });
  it("keeps the visitor on the page when files cannot survive sign-in", async () => {
    doubles.load.mockResolvedValue({ title: "Test", markerFile: photo(), videoFile: video(), edits: {} });
    doubles.save.mockRejectedValue(new Error("quota"));
    setup();
    await screen.findByRole("heading", { name: "Оживите своё фото" });
    fireEvent.click(screen.getByRole("button", { name: "Создать аккаунт и продолжить" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Не удалось сохранить фото и видео перед входом"),
    );
    expect(screen.queryByText("/register?next=%2Ftry")).not.toBeInTheDocument();
  });
  it("does not route an existing paid account into a free-work creation", async () => {
    doubles.session = { user: { id: "user-a" } };
    doubles.status.mockResolvedValue({ eligible: false, isDemo: false, itemId: null, expired: false, upgraded: false });
    setup();
    await screen.findByRole("heading", { name: "Ваш кабинет уже открыт" });
    expect(screen.queryByText("Trial creator")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Открыть кабинет" })).toHaveAttribute("href", "/dashboard");
  });
  it("shows an expired existing work instead of asking for a new creation", async () => {
    doubles.session = { user: { id: "user-a" } };
    doubles.status.mockResolvedValue({
      eligible: true,
      isDemo: true,
      itemId: "item-a",
      expired: true,
      upgraded: false,
    });
    setup();
    await screen.findByRole("heading", { name: "Срок демо завершён" });
    expect(screen.queryByText("Trial creator")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Открыть работу" })).toHaveAttribute("href", "/items/item-a");
  });
});
