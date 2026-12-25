import { createHmac, randomBytes } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";

const minute = 60000;
export const counters = ["signup", "recover", "login", "failed", "captcha", "blocked", "rest", "unavailable", "mail"];
const empty = () => Object.fromEntries(counters.map((k) => [k, 0]));

export function metrics(file, clock = Date.now) {
  const now = () => Math.floor(clock() / minute);
  let rows = [],
    since = clock(),
    alerts = [];
  if (file) {
    try {
      ({ rows, since, alerts } = JSON.parse(readFileSync(file, "utf8")));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  function prune() {
    const cutoff = now() - 1440;
    while (rows.length && rows[0].minute <= cutoff) rows.shift();
    while (alerts.length && alerts[0].minute <= cutoff) alerts.shift();
  }
  function sum(minutes) {
    prune();
    const total = empty();
    for (let i = rows.length - 1; i >= 0 && rows[i].minute > now() - minutes; i--) {
      for (const key of counters) total[key] += rows[i][key] ?? 0;
    }
    return total;
  }
  let dirty = false;
  function save() {
    if (!file || !dirty) return;
    prune();
    writeFileSync(file + ".tmp", JSON.stringify({ rows, since, alerts }), { mode: 0o600 });
    renameSync(file + ".tmp", file);
    dirty = false;
  }
  const limits = { blocked: 10, failed: 15, captcha: 10, unavailable: 5, signup: 25 };
  return {
    add(key) {
      dirty = true;
      if (rows.at(-1)?.minute !== now()) {
        prune();
        rows.push({ minute: now(), ...empty() });
      }
      rows.at(-1)[key]++;
      if (!limits[key] || alerts.some((a) => a.key === key && a.minute > now() - 30)) return;
      const count = sum(5)[key];
      if (count >= limits[key]) alerts.push({ minute: now(), key, count });
    },
    save,
    summary: () => ({ since, at: clock(), day: sum(1440), recent: sum(5), alerts: alerts.slice(-10).reverse() }),
  };
}

// Single replica. Never keep raw addresses, e-mail addresses or passwords in counters.
export function limits(clock = Date.now) {
  const secret = randomBytes(32);
  const map = new Map();
  const key = (s) => createHmac("sha256", secret).update(s).digest("base64url");
  let nextSweep = 0;
  function bucket(id, seconds) {
    const t = clock();
    if (t >= nextSweep) {
      for (const [k, v] of map) if (v.end <= t) map.delete(k);
      nextSweep = t + 15000;
    }
    let item = map.get(id);
    if (!item || item.end <= t) {
      if (map.size >= 30000) return null;
      item = { n: 0, end: t + seconds * 1000, until: 0 };
      map.set(id, item);
    }
    return item;
  }
  function take(id, max, seconds) {
    const b = bucket(key(id), seconds);
    return !b ? 30 : ++b.n > max ? Math.max(1, Math.ceil((b.end - clock()) / 1000)) : 0;
  }
  return {
    take,
    login(ip, identity) {
      const pair = bucket(key(JSON.stringify(["pair", ip, identity])), 900);
      const target = bucket(key("target:" + identity), 900);
      if (!pair || !target) return { wait: 30 };
      const wait = Math.ceil((Math.max(pair.until, target.until) - clock()) / 1000);
      if (wait > 0) return { wait };
      // Reserve before awaiting the upstream so simultaneous attempts cannot skip the cooldown.
      if (pair.busy || (target.active ?? 0) >= 3) return { wait: 2 };
      pair.busy = true;
      target.active = (target.active ?? 0) + 1;
      return {
        wait: 0,
        finish(status) {
          pair.busy = false;
          target.active--;
          if (status >= 200 && status < 300) {
            for (const b of [pair, target]) {
              b.n = 0;
              b.until = 0;
            }
          } else if ([400, 401, 403, 422].includes(status)) {
            for (const [b, start, cap] of [
              [pair, 3, 300],
              [target, 10, 30],
            ]) {
              if (++b.n >= start) {
                b.until = clock() + 1000 * Math.min(cap, 2 ** Math.min(10, b.n - start + 1));
                b.end = clock() + 900000;
              }
            }
          }
        },
      };
    },
  };
}
