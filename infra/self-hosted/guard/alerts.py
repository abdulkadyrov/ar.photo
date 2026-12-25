"""One systemd timer tick. No web listener, Telegram updates or client data."""
import json
import os
import re
import sqlite3
import sys
import time
from contextlib import closing
from datetime import datetime, timezone, timedelta
from http.client import HTTPSConnection, HTTPException
from pathlib import Path

LABELS = {
    "blocked": "Ограничено запросов",
    "failed": "Неудачных входов",
    "captcha": "Отклонено проверкой от спама",
    "unavailable": "Ошибок сервиса авторизации",
    "signup": "Попыток регистрации",
}
MSK = timezone(timedelta(hours=3))


def ingest(db, events, now):
    if not isinstance(events, list):
        raise ValueError()
    with db:
        db.execute("""CREATE TABLE IF NOT EXISTS events (
            kind TEXT, minute INTEGER, total INTEGER, delivered INTEGER,
            PRIMARY KEY (kind, minute))""")
        db.execute("""CREATE TABLE IF NOT EXISTS backoff (
            id INTEGER PRIMARY KEY CHECK(id=1), failures INTEGER, retry_at INTEGER)""")
        db.execute("INSERT OR IGNORE INTO backoff VALUES(1, 0, 0)")
        minute = now // 60
        db.execute("DELETE FROM events WHERE minute <= ?", (minute - 7 * 1440,))
        for event in events:
            if not isinstance(event, dict):
                continue
            key, stamp, count = (event.get(k) for k in ("key", "minute", "count"))
            if (isinstance(key, str) and key in LABELS
                    and type(stamp) is int and minute - 1440 < stamp <= minute
                    and type(count) is int and 0 < count <= 2**31 - 1):
                db.execute("INSERT OR IGNORE INTO events VALUES(?, ?, ?, NULL)",
                           (key, stamp, count))


def message(rows, test):
    lines = ["Хан Зама · Тест уведомлений защиты\nСервер отправил сообщение напрямую. "
             "Данные учебные, тревоги нет." if test else "Хан Зама · Подозрительная активность"]
    for key, minute, count in rows:
        stamp = datetime.fromtimestamp(minute * 60, MSK)
        lines.append(f"{stamp:%d.%m %H:%M} МСК · {LABELS[key]} за 5 минут — {count}")
    return "\n".join(lines)


def send(config, text):
    token, chat = config["token"], config["chat_id"]
    if not re.fullmatch(r"[0-9]+:[A-Za-z0-9_-]+", token) or type(chat) is not int or chat <= 0:
        raise ValueError()
    body = json.dumps({"chat_id": chat, "text": text, "protect_content": True})
    # Fixed endpoint, standard TLS verification, no redirects. Never log URLs or responses.
    try:
        with closing(HTTPSConnection("api.telegram.org", timeout=10)) as conn:
            conn.request("POST", f"/bot{token}/sendMessage", body,
                         {"Content-Type": "application/json"})
            response = conn.getresponse()
            result = json.loads(response.read(65536))
            if response.status == 429:
                wait = result.get("parameters", {}).get("retry_after")
                return False, wait if type(wait) is int and 0 < wait <= 2**31 - 1 else 60
            sent = result.get("result", {})
            target = sent.get("chat", {})
            accepted = (response.status == 200 and result.get("ok") is True
                        and target.get("type") == "private" and target.get("id") == chat
                        and type(sent.get("message_id")) is int and sent["message_id"] > 0)
            return accepted, 0
    except (OSError, HTTPException, ValueError, AttributeError):
        return False, 0


def tick(db, events, now, deliver, test=False):
    ingest(db, events, now)
    failures, retry_at = db.execute("SELECT failures, retry_at FROM backoff").fetchone()
    if now < retry_at:
        return
    rows = db.execute("""SELECT kind, minute, total FROM events
                         WHERE delivered IS NULL ORDER BY minute, kind LIMIT 8""").fetchall()
    if not rows:
        return
    started = time.monotonic()
    accepted, wait = deliver(message(rows, test))
    now += int(time.monotonic() - started)
    with db:
        if accepted:
            db.executemany("UPDATE events SET delivered=? WHERE kind=? AND minute=?",
                           [(now, key, minute) for key, minute, _ in rows])
            db.execute("UPDATE backoff SET failures=0, retry_at=0")
            print(f"Telegram accepted {len(rows)} event(s) in private chat", flush=True)
        else:
            delay = max(wait, min(900, 30 * 2**min(failures, 5)))
            db.execute("UPDATE backoff SET failures=failures+1, retry_at=?", (now + delay,))
            print(f"Telegram not confirmed, retry in {delay}s", file=sys.stderr)


def main():
    directory = Path(os.environ["CREDENTIALS_DIRECTORY"])
    events = json.loads((directory / "metrics").read_bytes())["alerts"]
    config = json.loads((directory / "telegram").read_bytes())
    # systemd serializes calls to this oneshot unit, including during network timeouts.
    with closing(sqlite3.connect(Path(os.environ["STATE_DIRECTORY"]) / "alerts.sqlite")) as db:
        tick(db, events, int(time.time()), lambda body: send(config, body),
             test=sys.argv[1:] == ["--self-test"])


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Cannot process AR guard notifications. Check service credentials, metrics and state.")
