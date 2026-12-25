import { useEffect, useRef, useState } from "react";

type Turnstile = {
  render: (node: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
};
let script: Promise<Turnstile> | undefined;
function loadTurnstile() {
  if (!script)
    script = new Promise<Turnstile>((resolve, reject) => {
      const el = document.createElement("script");
      el.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      el.async = true;
      el.onload = () => {
        const api = (window as Window & { turnstile?: Turnstile }).turnstile;
        if (api) resolve(api);
        else reject();
      };
      el.onerror = () => reject();
      document.head.appendChild(el);
    }).catch((error) => {
      script = undefined;
      throw error;
    });
  return script;
}

export function BotCheck({ action, onToken }: { action: "signup" | "recover"; onToken: (value: string) => void }) {
  const mount = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const node = mount.current!;
    let disposed = false;
    let remove: (() => void) | undefined;
    const controller = new AbortController();
    const fail = () => {
      if (!disposed) {
        onToken("");
        setFailed(true);
      }
    };
    const timer = window.setTimeout(fail, 30000);
    const update = (value: string) => {
      if (disposed) return;
      if (value) {
        window.clearTimeout(timer);
        setFailed(false);
      }
      onToken(value);
    };
    async function init() {
      const res = await fetch("/ar.photo/security/config", { cache: "no-store", signal: controller.signal });
      if (!res.ok) throw Error();
      const config = await res.json();
      if (disposed) return;
      if (config.provider === "turnstile" && config.sitekey) {
        const api = await loadTurnstile();
        if (disposed) return;
        const id = api.render(node, {
          sitekey: config.sitekey,
          action,
          language: "ru",
          size: "compact",
          callback: update,
          "expired-callback": fail,
          "error-callback": fail,
        });
        remove = () => api.remove(id);
        window.clearTimeout(timer);
      } else if (config.provider === "altcha") {
        await import("altcha");
        await import("altcha/i18n/ru");
        if (disposed) return;
        const widget = document.createElement("altcha-widget");
        widget.setAttribute("auto", "onload");
        widget.setAttribute("language", "ru");
        widget.setAttribute("workers", "2");
        widget.setAttribute("challenge", "/ar.photo/security/challenge?action=" + action);
        widget.addEventListener("statechange", (event) => {
          const { state, payload } = (event as CustomEvent).detail;
          if (state === "error" || state === "expired") fail();
          else update(state === "verified" ? payload : "");
        });
        widget.addEventListener("verified", (event) => update((event as CustomEvent).detail.payload));
        node.replaceChildren(widget);
      } else throw Error();
    }
    void init().catch(fail);
    return () => {
      disposed = true;
      controller.abort();
      window.clearTimeout(timer);
      remove?.();
      node.replaceChildren();
    };
  }, [action, attempt, onToken]);
  return (
    <div className="min-w-0" aria-label="Защита от спама">
      <div className="min-w-0" ref={mount} />
      {failed && (
        <div role="alert" className="text-sm">
          Проверка не завершена.{" "}
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => {
              onToken("");
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          >
            Повторить проверку
          </button>
        </div>
      )}
    </div>
  );
}
