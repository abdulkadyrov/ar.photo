import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleHelp } from "lucide-react";
import "./giftGuide.css";

const lessons = {
  print: [
    [
      "materials",
      "Подготовьте портрет",
      "Скачайте референс. В ChatGPT добавьте его, портрет получателя и скопированный промпт.",
    ],
    ["upload", "Загрузите изображение", "Отметьте согласие и выберите готовый макет из ChatGPT."],
    ["placement", "Разместите QR", "После загрузки перетащите код на свободное место. Ползунок меняет его размер."],
    ["save", "Сохраните для печати", "Сохраните наклейку. Видео можно добавить сразу или позже по напечатанному QR."],
  ],
  video: [
    ["library", "Выберите материал", "Откройте шаблон, чтобы посмотреть ролик или послушать музыку."],
    ["choose", "Добавьте видео", "Возьмите ролик целиком или выберите своё видео со звуком шаблона."],
  ],
  timeline: [
    [
      "tracks",
      "Проверьте монтаж",
      "Верхняя дорожка показывает видео, нижняя — его звук. Перемещайтесь по шкале для просмотра.",
    ],
    [
      "replace",
      "Поменяйте видеоряд",
      "Выберите другое видео, чтобы оставить выбранную музыку. Когда всё готово, сохраните результат.",
    ],
  ],
} as const;

type Stage = keyof typeof lessons;
const seen = new Set<string>();

export function GiftGuide({ stage }: { stage: Stage }) {
  return <StageGuide key={stage} stage={stage} />;
}

function StageGuide({ stage }: { stage: Stage }) {
  const key = "khanzama.gift-guide.v1." + stage;
  const [index, setIndex] = useState<number | null>(() => {
    if (seen.has(key)) return null;
    try {
      return localStorage.getItem(key) ? null : 0;
    } catch {
      return 0;
    }
  });
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const help = useRef<HTMLButtonElement>(null);
  const manual = useRef(false);
  const steps = lessons[stage];
  const step = index === null ? undefined : steps[index];
  useEffect(() => {
    if (!step) return;
    const root = help.current?.parentElement;
    if (!root) return;
    const hint = document.createElement("div");
    hint.className = "gift-guide-anchor";
    let active: HTMLElement | null = null;
    function attach() {
      const target = root!.querySelector<HTMLElement>('[data-gift-guide="' + step![0] + '"]');
      if (!target || target === active) return;
      active?.classList.remove("gift-guide-target");
      active = target;
      target.classList.add("gift-guide-target");
      target.before(hint);
      setAnchor(hint);
      if (manual.current) hint.scrollIntoView({ block: "center" });
    }
    attach();
    const observer = new MutationObserver(attach);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      active?.classList.remove("gift-guide-target");
      hint.remove();
      setAnchor(null);
    };
  }, [step]);

  function finish() {
    seen.add(key);
    try {
      localStorage.setItem(key, "1");
    } catch {
      /* Session fallback above. */
    }
    manual.current = false;
    setIndex(null);
    help.current?.focus({ preventScroll: true });
  }
  const card = step && index !== null && (
    <aside className="gift-guide-tip" aria-label="Подсказка редактора" aria-live="polite">
      <small>
        Подсказка {index + 1} из {steps.length}
      </small>
      <strong>{step[1]}</strong>
      <p>{step[2]}</p>
      <div>
        <button type="button" onClick={finish}>
          Скрыть подсказки
        </button>
        <button
          type="button"
          onClick={() => {
            manual.current = true;
            if (index + 1 === steps.length) finish();
            else setIndex(index + 1);
          }}
        >
          {index + 1 === steps.length ? "Понятно" : "Далее"}
        </button>
      </div>
    </aside>
  );
  return (
    <>
      <button
        ref={help}
        type="button"
        className="gift-guide-help"
        onClick={() => {
          manual.current = true;
          if (index === 0) anchor?.scrollIntoView({ block: "center" });
          else setIndex(0);
        }}
      >
        <CircleHelp size={16} /> Как пользоваться
      </button>
      {anchor ? createPortal(card, anchor) : card}
    </>
  );
}
