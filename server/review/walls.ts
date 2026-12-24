import type Database from 'better-sqlite3';
import type { BackendName, RunnerError } from './types';

export const DEFAULT_WALL_MS = 30 * 60_000;
export const MAX_WALL_MS = 24 * 3600_000;
export const WALLS_META_KEY = 'review_walls';

export function plainQuotes(text: string): string {
  return text.replace(/[‘’ʼ′]/g, "'").replace(/[“”]/g, '"');
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const TZ_RX = /\(([A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+|UTC)\)/;

const DATED_RX = /(?:resets?|try again|available|back)\s+(?:at\s+|on\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(?:(\d{4}),?\s*)?(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\b\.?/i;

const CLOCK_RX = /(?:resets?|try again)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\b\.?/i;

const CLOCK24_RX = /(?:resets?|try again)\s+(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)(?!\s*[ap]\.?\s*m|\d)/i;

const IN_RX = /\bin\s+(?:(\d+)\s*(?:h|hr|hrs|hours?)\b)?\s*(?:(?:and\s+)?(\d+)\s*(?:m|min|mins|minutes?)\b)?/gi;
const ISO_RX = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))/;

export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function partsIn(ms: number, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const out: Record<string, number> = {};
  for (const p of fmt.formatToParts(new Date(ms))) if (p.type !== 'literal') out[p.type] = Number(p.value);
  if (out.hour === 24) out.hour = 0;
  return out as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

export function zonedToUtc(p: { year: number; month: number; day: number; hour: number; minute: number }, timeZone: string): number {
  const wanted = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const seen = partsIn(guess, timeZone);
    const drift = wanted - Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second);
    if (drift === 0) break;
    guess += drift;
  }
  return guess;
}

export const JUST_PASSED_MS = 60 * 60_000;

function dueNow(at: number, now: number): number | null {
  return now < at + 60_000 ? at + 60_000 : null;
}

function hour24(h: number, meridiem: string): number | null {
  if (h < 1 || h > 12) return null;
  const base = h === 12 ? 0 : h;
  return meridiem.toLowerCase() === 'p' ? base + 12 : base;
}

export function parseResetAt(text: string | null | undefined, now: number = Date.now(), timeZone: string = localTimeZone()): number | null {
  const s = plainQuotes(String(text ?? ''));
  if (!s) return null;
  const iso = ISO_RX.exec(s);
  if (iso) {
    const at = Date.parse(iso[1]);
    if (Number.isFinite(at) && at > now) return at;
  }
  const tz = TZ_RX.exec(s)?.[1] ?? timeZone;
  try {
    const d = DATED_RX.exec(s);
    if (d) {
      const month = MONTHS.indexOf(d[1].slice(0, 3).toLowerCase()) + 1;
      const day = Number(d[2]);
      const hour = hour24(Number(d[4]), d[6]);
      const minute = d[5] ? Number(d[5]) : 0;
      if (month >= 1 && day >= 1 && day <= 31 && hour !== null && minute <= 59) {
        const here = partsIn(now, tz);
        let year = d[3] ? Number(d[3]) : here.year;
        let at = zonedToUtc({ year, month, day, hour, minute }, tz);

        if (!d[3] && at < now - 24 * 3600_000) { year += 1; at = zonedToUtc({ year, month, day, hour, minute }, tz); }
        if (!Number.isFinite(at)) return null;
        return at <= now && now - at < JUST_PASSED_MS ? dueNow(at, now) : at;
      }
    }
    let hour: number | null = null;
    let minute = 0;
    const c = CLOCK_RX.exec(s);
    const c24 = c ? null : CLOCK24_RX.exec(s);
    if (c) { hour = hour24(Number(c[1]), c[3]); minute = c[2] ? Number(c[2]) : 0; }
    else if (c24) { hour = Number(c24[1]); minute = Number(c24[2]); }
    if (hour !== null && minute <= 59) {
      const here = partsIn(now, tz);

      const onDay = (offset: number): number => {
        const t = new Date(Date.UTC(here.year, here.month - 1, here.day + offset));
        return zonedToUtc({ year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate(), hour, minute }, tz);
      };
      const today = onDay(0);

      const last = today <= now ? today : onDay(-1);
      if (last <= now && now - last < JUST_PASSED_MS) return Number.isFinite(last) ? dueNow(last, now) : null;

      const at = today > now ? today : onDay(1);
      return Number.isFinite(at) ? at : null;
    }
  } catch {
    return null;
  }
  IN_RX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IN_RX.exec(s))) {
    if (!m[1] && !m[2]) continue;
    const ms = ((m[1] ? Number(m[1]) : 0) * 60 + (m[2] ? Number(m[2]) : 0)) * 60_000;
    if (ms > 0) return now + ms;
  }
  return null;
}

export type WallBackend = Extract<BackendName, 'cli' | 'api' | 'codex' | 'key'>;
export const WALL_BACKENDS: WallBackend[] = ['cli', 'api', 'codex', 'key'];

export interface Wall {
  kind: 'quota' | 'auth';

  until: number;

  stated: number | null;

  exact: boolean;
  seenAt: number;

  evidence: string;
}

export type Walls = Partial<Record<WallBackend, Wall>>;

export const isWallBackend = (b: string): b is WallBackend => (WALL_BACKENDS as string[]).includes(b);

export function wallFor(err: Pick<RunnerError, 'kind' | 'message' | 'evidence' | 'resetAt'>, now: number = Date.now()): Wall | null {
  if (err.kind !== 'quota' && err.kind !== 'auth') return null;
  const stated = err.kind === 'quota' && typeof err.resetAt === 'number' && err.resetAt > now ? err.resetAt : null;
  return {
    kind: err.kind,
    until: stated !== null ? Math.min(stated, now + MAX_WALL_MS) : now + DEFAULT_WALL_MS,
    stated,
    exact: stated !== null,
    seenAt: now,
    evidence: String(err.evidence || err.message || '').slice(0, 300),
  };
}

export function addWall(walls: Walls, backend: WallBackend, next: Wall, now: number = Date.now()): Walls {
  const out = activeWalls(walls, now);
  const cur = out[backend];
  if (cur && cur.exact && !next.exact && cur.until > now) {
    out[backend] = { ...cur, seenAt: next.seenAt };
    return out;
  }
  out[backend] = next;
  return out;
}

export function activeWalls(walls: Walls, now: number = Date.now()): Walls {
  const out: Walls = {};
  for (const b of WALL_BACKENDS) {
    const w = walls[b];
    if (w && Number.isFinite(w.until) && w.until > now) out[b] = w;
  }
  return out;
}

export function clockText(at: number, now: number = Date.now(), timeZone: string = localTimeZone()): string {
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(at));
  const a = partsIn(at, timeZone);
  const b = partsIn(now, timeZone);
  if (a.year === b.year && a.month === b.month && a.day === b.day) return time;
  const date = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' }).format(new Date(at));
  return `${date}, ${time}`;
}

export function wallText(w: Wall, now: number = Date.now(), timeZone: string = localTimeZone()): string {
  if (w.kind === 'auth') return `not signed in (tried again after ${clockText(w.until, now, timeZone)})`;
  if (w.exact && w.stated !== null) return `out of usage until ${clockText(w.stated, now, timeZone)}`;
  return `out of usage (tried again after ${clockText(w.until, now, timeZone)})`;
}

function parseWalls(raw: string | null | undefined): Walls {
  if (!raw) return {};
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    const out: Walls = {};
    for (const b of WALL_BACKENDS) {
      const w = j?.[b] as Partial<Wall> | undefined;
      if (!w || (w.kind !== 'quota' && w.kind !== 'auth') || typeof w.until !== 'number') continue;
      out[b] = {
        kind: w.kind, until: w.until, stated: typeof w.stated === 'number' ? w.stated : null, exact: w.exact === true,
        seenAt: typeof w.seenAt === 'number' ? w.seenAt : 0, evidence: typeof w.evidence === 'string' ? w.evidence : '',
      };
    }
    return out;
  } catch { return {}; }
}

export function loadWalls(db: Database.Database | null | undefined, now: number = Date.now()): Walls {
  if (!db) return {};
  try {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(WALLS_META_KEY) as { value: string } | undefined;
    return activeWalls(parseWalls(row?.value), now);
  } catch { return {}; }
}

function saveWalls(db: Database.Database, walls: Walls): void {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(WALLS_META_KEY, JSON.stringify(walls));
}

export function recordWall(db: Database.Database | null | undefined, backend: BackendName, err: RunnerError, now: number = Date.now()): Wall | null {
  if (!isWallBackend(backend)) return null;
  const w = wallFor(err, now);
  if (!w) return null;
  const next = addWall(loadWalls(db, now), backend, w, now);
  if (db) { try { saveWalls(db, next); } catch (e) { console.warn(`[review] could not save the ${backend} wall: ${(e as Error).message}`); } }
  return next[backend] ?? w;
}

export function clearWall(db: Database.Database | null | undefined, backend: BackendName, now: number = Date.now()): void {
  if (!db || !isWallBackend(backend)) return;
  try {
    const cur = loadWalls(db, now);
    if (!cur[backend]) return;
    delete cur[backend];
    saveWalls(db, cur);
  } catch {  }
}

export function standDownText(label: string, kind: string, wall: Wall | null, now: number = Date.now(), timeZone: string = localTimeZone()): string {
  if (kind === 'auth') return `${label} is not signed in`;
  if (kind === 'quota' || kind === 'walled') {
    if (wall?.kind === 'auth') return `${label} is not signed in`;
    if (wall?.exact && wall.stated !== null) return `${label} is out of usage until ${clockText(wall.stated, now, timeZone)}`;
    return `${label} is out of usage`;
  }
  return `${label} is not available`;
}
