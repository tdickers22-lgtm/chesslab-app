import type DatabaseT from 'better-sqlite3';
import type { Glicko } from '../../shared/types';
import { SECTIONS, sectionById, themeSections, withParents, type Moved } from '../../shared/ratings';
import { glickoUpdate, inflateRd } from './glicko2';

type DB = DatabaseT.Database;
export interface Item { rating: number; rd: number }

export interface Look {

  src: string;
  ts: number;

  score: number;

  page: readonly string[];

  themes?: readonly string[];
  item: Item;

  name?: string;

  otherWay?: boolean;
}

export const VOL_OLD = 0.06, VOL_NEW = 0.045;
export const START_RD = 250;

export const OPENING_RD = 120;
const FIRST: Glicko = { rating: 1600, rd: 300, vol: VOL_OLD, games: 0 };

export const BLIND_UNDER = 700, BLIND_LEAST = 400;

const kept = new WeakMap<DB, Map<string, DatabaseT.Statement>>();
function sql(db: DB, text: string): DatabaseT.Statement {
  let m = kept.get(db);
  if (!m) kept.set(db, (m = new Map()));
  let s = m.get(text);
  if (!s) m.set(text, (s = db.prepare(text)));
  return s;
}
const meta = (db: DB, key: string): string | undefined => sql(db, 'SELECT value FROM meta WHERE key = ?').pluck().get(key) as string | undefined;
const stampKey = (section: string) => `rating_updated_${section}`;

const OLD_TRACKS = new Set(['standard', 'rush', 'blind']);

function lastUpdate(db: DB, section: string): number | null {
  const at = meta(db, stampKey(section));
  if (at) return Number(at);
  return OLD_TRACKS.has(section) ? (sql(db, 'SELECT MAX(ts) FROM attempts WHERE track = ?').pluck().get(section) as number | null) : null;
}

function fromGames(db: DB): number | null {
  try {
    return (sql(db, `SELECT user_rating FROM rated_games WHERE time_class IN ('rapid', 'blitz') AND user_rating IS NOT NULL
      ORDER BY time_class = 'rapid' DESC, end_time DESC LIMIT 1`).pluck().get() as number | undefined) ?? null;
  } catch { return null; }
}

const partsOf = (id: string): string[] => SECTIONS.filter((x) => x.parent === id).map((x) => x.id);

const PARTS_RD = 140;

export function startOf(db: DB, section: string, at = Date.now()): Glicko {
  if (section === 'standard') { const g = fromGames(db); return g === null ? { ...FIRST } : { ...FIRST, rating: g }; }
  const base = readRating(db, 'standard', at), up = sectionById(section)?.parent;
  if (section === 'rush') return { rating: base.rating, rd: 350, vol: VOL_OLD, games: 0 };
  if (section === 'blind') return { rating: Math.max(BLIND_LEAST, base.rating - BLIND_UNDER), rd: START_RD, vol: VOL_OLD, games: 0 };

  const parts = partsOf(section).map((id) => sql(db, 'SELECT rating, rd FROM ratings WHERE track = ? AND games > 0').get(id) as Item | undefined).filter((x): x is Item => !!x);
  if (parts.length) {
    const w = parts.reduce((n, x) => n + 1 / x.rd ** 2, 0);
    return { rating: parts.reduce((n, x) => n + x.rating / x.rd ** 2, 0) / w, rd: Math.min(START_RD, Math.max(PARTS_RD, 1 / Math.sqrt(w))), vol: VOL_NEW, games: 0 };
  }
  const from = up ? readRating(db, up, at) : base;
  if (section.split('.')[0] === 'openings') return { rating: from.rating, rd: OPENING_RD, vol: VOL_NEW, games: 0 };
  return { rating: from.rating, rd: Math.max(START_RD, up && !from.games ? from.rd : 0), vol: VOL_NEW, games: 0 };
}

export function readRating(db: DB, section: string, at = Date.now()): Glicko {
  const row = sql(db, 'SELECT rating, rd, vol, games FROM ratings WHERE track = ?').get(section) as Glicko | undefined;
  if (!row || (!row.games && section !== 'standard')) return startOf(db, section, at);

  return { ...row, rd: inflateRd(row.rd, row.games > 0 ? lastUpdate(db, section) : null, 350, at) };
}

function write(db: DB, section: string, g: Glicko, at: number): void {
  sql(db, 'INSERT INTO ratings (track, rating, rd, vol, games) VALUES (?, ?, ?, ?, ?) ON CONFLICT(track) DO UPDATE SET rating=excluded.rating, rd=excluded.rd, vol=excluded.vol, games=excluded.games')
    .run(section, g.rating, g.rd, g.vol, g.games);
  const prev = Number(meta(db, stampKey(section)) ?? 0) || 0;
  sql(db, 'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(stampKey(section), String(Math.max(prev, Math.round(at))));
}

export function itemNow(db: DB, name: string, first: Item): Glicko {
  const row = sql(db, 'SELECT rating, rd, vol, n AS games FROM rating_items WHERE id = ?').get(name) as Glicko | undefined;
  return row ?? { rating: first.rating, rd: first.rd, vol: VOL_NEW, games: 0 };
}

export function sectionsOf(look: Pick<Look, 'page' | 'themes'>): { page: string[]; themes: string[] } {

  const known = look.page.filter((id) => !!sectionById(id));
  if (known.length < look.page.length) console.error(`[ratings] not in shared/ratings.ts: ${look.page.filter((id) => !sectionById(id)).join(', ')}`);
  const page = [...new Set(known.flatMap(withParents))];
  const themes = themeSections(look.themes ?? []);

  const kinds = page.includes('endgame') ? themes.filter((t) => t.startsWith('endgame.') && !page.includes(t)) : [];
  page.push(...kinds);
  return { page, themes: themes.filter((t) => !page.includes(t)) };
}

export function rate(db: DB, look: Look): Moved[] {
  const had = movedBy(db, look.src);
  if (had.length) return had;
  const { page, themes } = sectionsOf(look), item = look.name ? itemNow(db, look.name, look.item) : { ...look.item, vol: VOL_NEW, games: 0 };
  const main = page.length ? readRating(db, page[0], look.ts) : null;
  let there: Item = item;
  if (look.otherWay && main) {
    const std = readRating(db, 'standard', look.ts);
    there = { rating: item.rating + std.rating - main.rating, rd: Math.min(350, Math.hypot(item.rd, main.rd)) };
  }
  const out: Moved[] = [];
  const all = [...page.map((id) => [id, item] as const), ...themes.map((id) => [id, there] as const)].map(([id, against]) => ({ id, against, before: readRating(db, id, look.ts) }));
  for (const { id, against, before } of all) {
    const after = glickoUpdate(before, against.rating, against.rd, look.score);
    write(db, id, after, look.ts);
    sql(db, 'INSERT INTO rating_events (section, ts, src, item, item_rating, item_rd, score, before, after, rd, n) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, look.ts, look.src, look.name ?? null, against.rating, against.rd, look.score, before.rating, after.rating, after.rd, after.games);
    out.push({ section: id, before: before.rating, after: after.rating, rd: after.rd, n: after.games });
  }
  if (look.name && main) {
    const now = glickoUpdate(item, main.rating, main.rd, 1 - look.score);
    sql(db, `INSERT INTO rating_items (id, rating, rd, vol, n, first) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET rating = excluded.rating, rd = excluded.rd, vol = excluded.vol, n = excluded.n`).run(look.name, now.rating, now.rd, now.vol, now.games, look.item.rating);
  }
  return out;
}

export function movedBy(db: DB, src: string): Moved[] {
  return sql(db, 'SELECT section, before, after, rd, n FROM rating_events WHERE src = ? ORDER BY id').all(src) as Moved[];
}

export const RATING_TABLES = `
  CREATE TABLE IF NOT EXISTS rating_events (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    section     TEXT    NOT NULL,
    ts          INTEGER NOT NULL,
    src         TEXT    NOT NULL,
    item        TEXT,
    item_rating REAL    NOT NULL,
    item_rd     REAL    NOT NULL,
    score       REAL    NOT NULL,
    before      REAL    NOT NULL,
    after       REAL    NOT NULL,
    rd          REAL    NOT NULL,
    n           INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_rating_events_src ON rating_events(src, section);
  CREATE INDEX IF NOT EXISTS idx_rating_events_section ON rating_events(section, id);
  CREATE TABLE IF NOT EXISTS rating_items (
    id     TEXT PRIMARY KEY,
    rating REAL    NOT NULL,
    rd     REAL    NOT NULL,
    vol    REAL    NOT NULL,
    n      INTEGER NOT NULL,
    first  REAL    NOT NULL
  );`;
