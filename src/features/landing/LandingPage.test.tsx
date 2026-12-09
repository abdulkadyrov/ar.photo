import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { LandingPage, PublicExamplePage } from "./LandingPage";

describe("public first visit", () => {
  it("offers a free trial and an example before authentication alongside published seller prices", () => {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Подарки");
    expect(screen.getByRole("link", { name: "Создать бесплатное демо" }).getAttribute("href")).toBe("/try");
    expect(screen.getByRole("link", { name: "Посмотреть пример" }).getAttribute("href")).toBe("/example");
    expect(screen.getByText("3 дня с момента готовности работы")).toBeInTheDocument();
    expect(screen.getByText("25 работ · 100 ₽ за работу")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Условия получения и оферта" }).getAttribute("href")).toContain(
      "offer.html",
    );
  });

  it("loads the safe showcase video only after an explicit preview action", () => {
    const { container } = render(
      <MemoryRouter>
        <PublicExamplePage />
      </MemoryRouter>,
    );
    expect(container.querySelector("video")).toBeNull();
    expect(screen.getByRole("link", { name: "Открыть AR-камеру" }).getAttribute("href")).toBe("/ar/kinder-example");
    expect(screen.getByRole("link", { name: "Скачать макет" }).getAttribute("download")).toBe("KHANZAMA-Kinder.jpg");
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    const scene = container.querySelector(".kinder-scene");
    for (const [phase, duration] of [
      ["gift", 550],
      ["aim", 1050],
      ["scan", 900],
      ["camera", 800],
      ["turn", 1050],
    ] as const) {
      expect(scene).toHaveAttribute("data-phase", phase);
      expect(container.querySelector("video")).toBeNull();
      act(() => vi.advanceTimersByTime(duration));
    }
    vi.useRealTimers();
    expect(container.querySelector("video")?.getAttribute("src")).toContain("demo/kinder/catalog.mp4");
    expect(container.querySelector("video")?.hasAttribute("playsinline")).toBe(true);
    fireEvent.error(container.querySelector("video")!);
    expect(screen.getByRole("alert").textContent).toContain("Видео не загрузилось");
  });
});
