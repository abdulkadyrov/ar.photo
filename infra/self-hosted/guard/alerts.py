"""Read only AR security events. Delivery stays with the existing local WAY AI worker."""
import json
import sqlite3
import time
from pathlib import Path
from urllib.request import build_opener, HTTPRedirectHandler, Request

HOME = Path.home()
WAY = HOME / ".local/share/way-ai/outbox.sqlite"
ROOT = Path(__file__).parent
LABELS = {
    "blocked": "Ограничено запросов",
    "failed": "Неудачных входов",
    "captcha": "Отклонено проверкой от спама",
    "unavailable": "Ошибок сервиса авторизации",
    "signup": "Попыток регистрации",
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def collect(way, events):
    now = int(time.time())
    with sqlite3.connect("file:" + str(way) + "?mode=rw", uri=True, timeout=5) as db:
        for event in events[:10]:
            key, minute, count = [event[k] for k in ("key", "minute", "count")]
            if (key not in LABELS or type(count) is not int or type(minute) is not int
                    or not 1 <= count <= 10000000 or not -120 <= now - minute * 60 < 86400):
                continue
            stamp = time.strftime("%d.%m %H:%M", time.localtime(minute * 60))
            message = (f"Хан Зама · безопасность · {stamp}\n{LABELS[key]} за 5 минут — {count}.\n"
                       "Проверьте раздел «Безопасность» в администрации.")
            db.execute("INSERT OR IGNORE INTO events(id,body,created,source) VALUES (?,?,?,?)",
                       (f"ar-guard-{key}-{minute}", message, now, "ar-security"))


def main():
    key = (ROOT / "monitor.key").read_text().strip()
    req = Request("https://khanzama.ru/ar.photo/security/alerts",
                  headers={"Authorization": "Bearer " + key, "Cache-Control": "no-store"})
    with build_opener(NoRedirect).open(req, timeout=15) as result:
        events = json.loads(result.read(8192))["alerts"]
    collect(WAY, events)


if __name__ == "__main__":
    main()
