import { useContext, useRef, useLayoutEffect, useEffect } from "react";
import { UNSAFE_NavigationContext, type Navigator } from "react-router-dom";
import { registerBuyerHistoryGuard } from "./postcardBuyerHistory";
/** Keep a selected File and its upload controller mounted until navigation is confirmed. */
export function useBuyerDepartureGuard(active: boolean, uploading: boolean) {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const guard = useRef({ active, uploading });
  useLayoutEffect(() => {
    guard.current = { active, uploading };
  }, [active, uploading]);
  useEffect(() => installBuyerDepartureGuard(navigator, guard), [navigator]);
  return <T>(action: () => T): T => {
    const previous = guard.current;
    guard.current = { active: false, uploading: false };
    try {
      return action();
    } finally {
      guard.current = previous;
    }
  };
}

/** BrowserRouter has no blocker API: wrap only this mounted buyer lifetime and restore on cleanup. */
function installBuyerDepartureGuard(navigator: Navigator, guard: { current: { active: boolean; uploading: boolean } }) {
  const readIndex = (state: unknown): number | null =>
    state && typeof state === "object" && "idx" in state && typeof state.idx === "number" ? state.idx : null;
  let currentIndex = readIndex(window.history.state);
  let restoring: { originalIndex: number; delta: number } | null = null;
  let allowedPopIndex: number | null = null;
  const confirm = () =>
    !guard.current.active ||
    window.confirm(
      guard.current.uploading
        ? "Прервать подготовку или загрузку и уйти? Несохранённое видео не будет опубликовано."
        : "Уйти без загрузки? Выбранное видео и изменения области показа пока не сохранены.",
    );
  const originalPush = navigator.push;
  const originalReplace = navigator.replace;
  const push: typeof navigator.push = (...args) => {
    if (confirm()) {
      originalPush.apply(navigator, args);
      currentIndex = readIndex(window.history.state);
    }
  };
  const replace: typeof navigator.replace = (...args) => {
    if (confirm()) {
      originalReplace.apply(navigator, args);
      currentIndex = readIndex(window.history.state);
    }
  };
  navigator.push = push;
  navigator.replace = replace;
  const pop = (event: PopStateEvent) => {
    const targetIndex = readIndex(event.state);
    if (allowedPopIndex !== null && targetIndex === allowedPopIndex) {
      allowedPopIndex = null;
      currentIndex = targetIndex;
      return;
    }
    if (restoring) {
      // Suppress both the attempted POP and its restoration before BrowserRouter sees them.
      event.stopImmediatePropagation();
      if (targetIndex !== restoring.originalIndex) {
        if (targetIndex !== null) window.history.go(restoring.originalIndex - targetIndex);
        return;
      }
      const { delta, originalIndex } = restoring;
      restoring = null;
      if (confirm()) {
        allowedPopIndex = originalIndex - delta;
        window.history.go(-delta);
      }
      return;
    }
    if (!guard.current.active || currentIndex === null || targetIndex === null || currentIndex === targetIndex) {
      currentIndex = targetIndex;
      return;
    }
    event.stopImmediatePropagation();
    restoring = { originalIndex: currentIndex, delta: currentIndex - targetIndex };
    // Restore the exact history entry before asking; cancel never unmounts the File/upload state.
    window.history.go(restoring.delta);
  };
  const unload = (event: BeforeUnloadEvent) => {
    if (guard.current.active) {
      event.preventDefault();
      event.returnValue = "";
    }
  };
  const unregisterPop = registerBuyerHistoryGuard(pop);
  window.addEventListener("beforeunload", unload);
  return () => {
    if (navigator.push === push) navigator.push = originalPush;
    if (navigator.replace === replace) navigator.replace = originalReplace;
    unregisterPop();
    window.removeEventListener("beforeunload", unload);
  };
}
