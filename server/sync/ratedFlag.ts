import fs from 'node:fs';
import path from 'node:path';
import type { Statement } from 'better-sqlite3';
import { db, getMeta, setMeta } from '../db/index';
import { archiveKind, pgnKind } from './kind';
import { header } from './ingest';

interface Archived { url?: string; uuid?: string; rated?: unknown; rules?: unknown }
export interface RatedFill {

  filled: number;

  unmatched: number;

  pending: string[];
}
export interface RatedFillDeps {

  dir: string;

  fetchMonth: ((year: number, month: number) => Promise<unknown[]>) | null;
  stop?: () => boolean;
  pauseMs?: number;
}

const DONE_KEY = 'rated_flag';

export const RATED_ONLY_SINCE_KEY = 'rated_only_since';

let put: Statement | null = null;
const setKind = (id: string, k: { rated: 0 | 1 | null; kind: string | null }): number =>
  k.kind === null ? 0 : (put ??= db.prepare('UPDATE games SET rated = ?, kind = ? WHERE id = ? AND kind IS NULL')).run(k.rated, k.kind, id).changes;

const openRows = (): Array<{ id: string; url: string | null; end: number; month: string }> => db.prepare(
  `SELECT id, url, end_time AS end, strftime('%Y-%m', end_time, 'unixepoch') AS month FROM games
    WHERE kind IS NULL AND COALESCE(source, 'chesscom') = 'chesscom'`).all() as Array<{ id: string; url: string | null; end: number; month: string }>;

function fillOwn(): number {
  let n = db.prepare(`UPDATE games SET rated = 0, kind = 'bot'
    WHERE kind IS NULL AND (time_class IN ('coach', 'voice') OR source = 'voice')`).run().changes;
  const rows = db.prepare(`SELECT id, pgn, opp_name FROM games WHERE kind IS NULL AND source IN ('pgn', 'lichess')`)
    .all() as Array<{ id: string; pgn: string | null; opp_name: string | null }>;
  for (const r of rows) n += setKind(r.id, { rated: null, kind: pgnKind((t) => header(r.pgn ?? '', t), r.opp_name) });
  return n;
}

const recordsOf = (x: unknown): Archived[] => (Array.isArray(x) ? x : (x as { games?: Archived[] } | null)?.games ?? []);

export async function fillRated(deps: RatedFillDeps): Promise<RatedFill> {
  const stop = deps.stop ?? (() => false);
  const done = readDone();
  const tried = new Set<string>(done.tried);

  for (const r of openRows()) if (r.end * 1000 > done.at) tried.delete(r.month);
  let filled = db.transaction(fillOwn)();

  const byUrl = new Map(openRows().filter((r) => r.url).map((r) => [r.url!, r.id]));
  const byId = new Set(byUrl.values());
  const take = db.transaction((records: readonly Archived[]) => {
    for (const g of records) {
      const id = (g.url && byUrl.get(g.url)) || (g.uuid && byId.has(g.uuid) ? g.uuid : null);
      if (id) filled += setKind(id, archiveKind(g));
    }
  });

  const openMonths = () => [...new Set(openRows().map((r) => r.month))].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort().reverse();

  for (const m of openMonths()) {
    if (stop()) break;
    const file = path.join(deps.dir, `${m}.json`);
    if (!fs.existsSync(file)) continue;
    try { take(recordsOf(JSON.parse(await fs.promises.readFile(file, 'utf8')))); }
    catch (err) { console.warn(`[rated] ${m}.json not read:`, String(err)); }
    await new Promise((r) => setImmediate(r));
  }

  let first = true;
  for (const m of openMonths()) {
    if (tried.has(m) || !deps.fetchMonth || stop()) continue;
    if (!first) await new Promise((r) => setTimeout(r, deps.pauseMs ?? 1000));
    first = false;
    try {
      const [y, mo] = m.split('-').map(Number);
      take(recordsOf(await deps.fetchMonth(y, mo)));
      tried.add(m);
    } catch (err) {
      console.warn(`[rated] ${m} not read from chess.com: ${(err as Error).message}`);
      break;
    }
  }

  const left = openRows();
  const pending = openMonths().filter((m) => !tried.has(m));
  if (!pending.length && !getMeta(RATED_ONLY_SINCE_KEY) && db.prepare("SELECT 1 FROM games WHERE kind = 'friend' LIMIT 1").get()) {
    setMeta(RATED_ONLY_SINCE_KEY, String(Date.now()));
  }
  setMeta(DONE_KEY, JSON.stringify({ tried: [...tried], unmatched: left.length, at: Date.now() }));
  return { filled, unmatched: left.length, pending };
}

function readDone(): { tried: string[]; at: number } {
  try {
    const v = JSON.parse(getMeta(DONE_KEY) || '{}') as { tried?: unknown; at?: unknown };
    return { tried: Array.isArray(v.tried) ? v.tried.map(String) : [], at: Number(v.at) || Infinity };
  } catch { return { tried: [], at: Infinity }; }
}

export function keepRated(records: readonly Archived[]): number {
  let n = 0;
  for (const g of records) {
    const id = g.uuid ?? g.url;
    if (id) n += setKind(id, archiveKind(g));
  }
  return n;
}

export function ratedOnlySince(now = Date.now()): number | null {
  const at = Number(getMeta(RATED_ONLY_SINCE_KEY));
  return at > 0 && now - at < 7 * 86_400_000 ? at : null;
}
