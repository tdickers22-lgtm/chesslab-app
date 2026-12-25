import { createHash } from 'node:crypto';
import type DatabaseT from 'better-sqlite3';
import rows from '../tablebase/old-classics.json';

type DB = DatabaseT.Database;
export interface OldClassic { family: string;  seed: string; id: string; goal: 'win' | 'draw'; est: number }

const mirror = (b: string) => b.split('/').map((r) => [...r].reverse().join('')).join('/');
const turned = (b: string) => b.split('/').reverse().join('/').replace(/[a-z]/gi, (p) => (p === p.toUpperCase() ? p.toLowerCase() : p.toUpperCase()));

export function positionId(fen: string): string {
  const [b, turn] = fen.split(' '), w = turn === 'b' ? turned(b) : b, m = mirror(w);
  return createHash('sha1').update(w < m ? w : m).digest('hex').slice(0, 10);
}
let made: OldClassic[] | null = null;
export function oldClassics(): OldClassic[] {
  return (made ??= Object.entries(rows as unknown as Record<string, Array<[string, number, string?]>>).flatMap(([family, list]) => list.map(([at, est, name]) => ({
    family, est, id: positionId(at), goal: family === 'philidor' ? 'draw' as const : 'win' as const,
    seed: `${family}:${name ?? `bank-${createHash('sha256').update(`${at} - - 0 1`).digest('hex').slice(0, 16)}`}`,
  }))));
}

export const ENDGAME_TABLES = `
  CREATE TABLE IF NOT EXISTS endgame_items (
    item   TEXT    PRIMARY KEY,
    family TEXT    NOT NULL,
    way    INTEGER NOT NULL,
    step   INTEGER NOT NULL,
    due    INTEGER,
    misses INTEGER NOT NULL,
    ts     INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_endgame_items_due ON endgame_items(due);
  CREATE TABLE IF NOT EXISTS endgame_attempts (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT    UNIQUE,
    ts        INTEGER NOT NULL,
    ref       TEXT    NOT NULL,
    item      TEXT    NOT NULL,
    page      TEXT,
    family    TEXT,
    goal      TEXT    NOT NULL,
    ok        INTEGER NOT NULL,
    score     REAL    NOT NULL,
    how       TEXT,
    moves     TEXT,
    time_ms   INTEGER,
    first     INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_endgame_attempts ON endgame_attempts(family, ts);
  CREATE TABLE IF NOT EXISTS endgame_own (
    ref   TEXT    PRIMARY KEY,
    truth TEXT    NOT NULL,
    by    TEXT    NOT NULL,
    ts    INTEGER NOT NULL
  );`;

function rename(db: DB, from: string, to: string): void {
  const n = (id: string) => db.prepare('SELECT n FROM rating_items WHERE id = ?').pluck().get(id) as number | undefined, a = n(from), b = n(to);
  if (a !== undefined && b !== undefined) db.prepare('DELETE FROM rating_items WHERE id = ?').run(a > b ? to : from);
  db.prepare('UPDATE rating_items SET id = ? WHERE id = ?').run(to, from);
  db.prepare('UPDATE rating_events SET item = ? WHERE item = ?').run(to, from);
}

export function endgamesUp(db: DB): void {
  db.exec(ENDGAME_TABLES);
  const by = new Map(oldClassics().map((x) => [`e:${x.seed}`, `e:${x.id}`]));
  const old = db.prepare("SELECT id FROM rating_items WHERE id LIKE 'e:%:%' UNION SELECT item FROM rating_events WHERE item LIKE 'e:%:%'").pluck().all() as string[];
  for (const o of old) { const to = by.get(o); if (to) rename(db, o, to); }
}

export function endgamesDown(db: DB): boolean {
  if (db.pragma('user_version', { simple: true }) !== 20) return false;
  db.transaction(() => {
    const by = new Map(oldClassics().map((x) => [`e:${x.id}`, `e:${x.seed}`]));
    for (const id of db.prepare("SELECT id FROM rating_items WHERE id LIKE 'e:%'").pluck().all() as string[]) { const to = by.get(id); if (to) rename(db, id, to); }
    db.pragma('user_version = 19');
  })();
  return true;
}
