import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleHelp } from "lucide-react";
import "./giftGuide.css";

const lessons = {
  print: [
    ["ref", "Скачайте референс для будущей наклейки."],
    ["prompt", "Скопируйте текст задания для ChatGPT."],
    ["chat", "Приложите референс и портрет в ChatGPT, затем вставьте задание."],
    ["uploadbtn", "Загрузите готовую картинку. На ней можно передвинуть QR и изменить его размер."],
    ["save", "Сохраните наклейку для печати. Видео можно добавить позже."],
  ],
  video: [
    ["library", "Нажмите на шаблон, чтобы посмотреть ролик или послушать музыку."],
    ["choose", "Примените выбранный материал к подарку."],
  ],
  timeline: [
    ["tracks", "Перемещайтесь по шкале, чтобы проверить видео и звук."],
    ["replace", "Замените видеоряд, сохранив выбранную музыку."],
  ],
} as const;

const controls: Record<string, string> = {
  library: ".gift-recipient-clip",
  choose: "button",
  tracks: "input[type=range]",
};

type Stage = keyof typeof lessons;
const seen = new Set<string>();

export function GiftGuide({ stage }: { stage: Stage }) {
  return <StageGuide key={stage} stage={stage} />;
}

function StageGuide({ stage }: { stage: Stage }) {
  const key = "khanzama.gift-guide.v2." + stage;
  const [index, setIndex] = useState<number | null>(() => {
    if (seen.has(key)) return null;
    try {
      return localStorage.getItem(key) ? null : 0;
    } catch {
      return 0;
    }
  });
  const help = useRef<HTMLButtonElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const [replay, setReplay] = useState(0);
  const steps = lessons[stage];
  const step = index === null ? undefined : steps[index];
  const finish = useCallback(() => {
    seen.add(key);
    try {
      localStorage.setItem(key, "1");
    } catch {
      /* Remember this session. */
    }
    setIndex(null);
    help.current?.focus({ preventScroll: true });
  }, [key]);

  useLayoutEffect(() => {
    const root = help.current?.parentElement;
    const layer = overlay.current,
      tip = bubble.current,
      halo = ring.current;
    if (!step || !root || !layer || !tip || !halo) return;
    let target: HTMLElement | null = null;
    let frame = 0;
    const selector = '[data-gift-guide="' + step[0] + '"]' + (controls[step[0]] ? " " + controls[step[0]] : "");
    function measure() {
      frame = 0;
      const next = root!.querySelector<HTMLElement>(selector);
      if (next !== target) {
        if (target) resize.unobserve(target);
        target = next;
        if (target) {
          resize.observe(target);
          target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        }
      }
      const rect = target?.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const nav = document.querySelector(".mobile-nav")?.getBoundingClientRect();
      const bottom = nav?.height ? Math.min(nav.top, window.innerHeight) : window.innerHeight;
      if (!rect?.height || rect.bottom < 6 || rect.top > bottom - 6 || !target?.getClientRects().length) {
        layer!.style.visibility = "hidden";
        return;
      }
      const x = rect.left + rect.width / 2;
      const margin = 9;
      const tipRect = tip!.getBoundingClientRect();
      const left = Math.max(margin, Math.min(x - tipRect.width / 2, width - tipRect.width - margin));
      const below = rect.bottom + 14;
      const above = rect.top - tipRect.height - 14;
      const useAbove = below + tipRect.height > bottom - margin && rect.top > bottom - rect.bottom;
      const top = Math.max(margin, Math.min(useAbove ? above : below, bottom - tipRect.height - margin));
      Object.assign(halo!.style, {
        left: rect.left - 3 + "px",
        top: rect.top - 4 + "px",
        width: rect.width + 6 + "px",
        height: rect.height + 8 + "px",
      });
      Object.assign(tip!.style, { left: left + "px", top: top + "px" });
      tip!.style.setProperty("--guide-arrow", Math.max(16, Math.min(x - left, tipRect.width - 16)) + "px");
      tip!.dataset.side = useAbove ? "above" : "below";
      layer!.style.visibility = "visible";
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") finish();
    }
    const resize = new ResizeObserver(schedule);
    resize.observe(root);
    resize.observe(tip);
    const observer = new MutationObserver(schedule);
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    measure();
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    window.addEventListener("keydown", onKey);
    return () => {
      observer.disconnect();
      resize.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("keydown", onKey);
    };
  }, [step, replay, finish]);

  return (
    <>
      <button
        ref={help}
        type="button"
        className="gift-guide-help"
        onClick={() => {
          setIndex(0);
          setReplay((value) => value + 1);
        }}
      >
        <CircleHelp size={16} /> Как пользоваться
      </button>
      {step &&
        index !== null &&
        createPortal(
          <div ref={overlay} className="gift-guide-overlay">
            <div ref={ring} aria-hidden="true" className="gift-guide-ring" />
            <aside
              ref={bubble}
              className="gift-guide-tip"
              data-guide-target={step[0]}
              aria-label="Подсказка редактора"
              aria-live="polite"
            >
              <small>
                Шаг {index + 1} из {steps.length}
              </small>
              <p>{step[1]}</p>
              <div>
                <button type="button" aria-label="Скрыть подсказки" onClick={finish}>
                  Пропустить
                </button>
                <button type="button" onClick={() => (index + 1 === steps.length ? finish() : setIndex(index + 1))}>
                  {index + 1 === steps.length ? "Понятно" : "Далее"}
                </button>
              </div>
            </aside>
          </div>,
          document.body,
        )}
    </>
  );
}
