import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { LandingPage, PublicExamplePage } from "./LandingPage";

describe("public first visit", () => {
  it("offers a free trial and an example before authentication alongside published seller prices", () => {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Фотографии");
    expect(screen.getByRole("link", { name: /Оживить своё фото/ }).getAttribute("href")).toBe("/try");
    expect(screen.getByRole("link", { name: "Посмотреть пример" }).getAttribute("href")).toBe("/example");
    expect(screen.getByText(/Первая деморабота/).textContent).toContain("3 дня");
    expect(screen.getByText("25 работ · 100 ₽ за работу")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Условия получения и оферта" }).getAttribute("href")).toContain("offer.html");
  });

  it("loads the safe showcase video only after an explicit preview action", () => {
    const { container } = render(
      <MemoryRouter>
        <PublicExamplePage />
      </MemoryRouter>,
    );
    expect(container.querySelector("video")).toBeNull();
    expect(screen.getByRole("link", { name: "Открыть AR-камеру" }).getAttribute("href")).toBe("/ar/example");
    expect(screen.getByRole("link", { name: "Скачать открытку" }).getAttribute("download")).toBe("KHANZAMA-demo.jpg");
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    expect(container.querySelector("video")?.getAttribute("src")).toContain("demo/example.mp4");
    expect(container.querySelector("video")?.hasAttribute("controls")).toBe(true);
    fireEvent.error(container.querySelector("video")!);
    expect(screen.getByRole("alert").textContent).toContain("Не удалось загрузить видео");
  });
});
