import { publicCardTokenPattern } from "./postcardBuyerApi";

// This preference changes only which public card this browser opens. Never
// substitute an identifier inside an API call, upload or private edit link.
const key = (printed: string) => "khanzama-device-card-v1:" + printed;
export function devicePostcard(printed: string) {
  if (!publicCardTokenPattern.test(printed)) return printed;
  try {
    const saved = localStorage.getItem(key(printed));
    return saved && publicCardTokenPattern.test(saved) ? saved : printed;
  } catch {
    return printed;
  }
}

export function setDevicePostcard(printed: string, personal: string, enabled: boolean) {
  if (!publicCardTokenPattern.test(printed) || !publicCardTokenPattern.test(personal) || personal === printed)
    throw new Error("Проверьте ссылку настройки.");
  const current = devicePostcard(printed);
  if (current !== printed && current !== personal)
    throw new Error("Для этого QR уже выбрана другая открытка. Сначала отключите прежнюю настройку.");
  try {
    if (enabled) localStorage.setItem(key(printed), personal);
    else localStorage.removeItem(key(printed));
    if (localStorage.getItem(key(printed)) === (enabled ? personal : null)) return;
  } catch {
    // Browsers can deny storage in private mode.
  }
  throw new Error("Не удалось сохранить выбор. Откройте ссылку в обычной вкладке и разрешите хранение данных.");
}
