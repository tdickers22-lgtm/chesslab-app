import Database from 'better-sqlite3';
import { Chess } from 'chess.js';
import path from 'path';
import { existsSync } from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MASTERS_PATH = process.env.CHESSLAB_MASTERS_DB || path.resolve(__dirname, '../../data/masters.db');

let handle: Database.Database | null | undefined;

export function masters(): Database.Database | null {
  if (handle !== undefined) return handle;
  handle = existsSync(MASTERS_PATH) ? new Database(MASTERS_PATH, { readonly: true, fileMustExist: true }) : null;
  return handle;
}

export interface MasterGame {
  id: string;
  white: string;
  black: string;
  result: string;
  event: string | null;
  site: string | null;
  date: string | null;
  year: number | null;
  round: string | null;
  white_elo: number | null;
  black_elo: number | null;
  eco: string | null;
  ply: number;

  san: string;
  engine?: number;
}

export interface GameQuery {

  player?: string;
  white?: string;
  black?: string;

  vs?: [string, string];
  eco?: string;
  tag?: string;
  yearMin?: number;
  yearMax?: number;
  minElo?: number;
  result?: '1-0' | '0-1' | '1/2-1/2';
  plyMin?: number;
  plyMax?: number;

  startsWith?: string[];
  limit?: number;
  offset?: number;

  order?: 'longest' | 'shortest' | 'oldest' | 'newest' | 'elo';

  includeEngines?: boolean;
}

export function searchGames(q: GameQuery): MasterGame[] {
  const db = masters();
  if (!db) return [];
  const where: string[] = [];
  const params: Record<string, unknown> = {};
  if (!q.includeEngines) where.push('g.engine = 0');

  const nameClause = (col: string, key: string, val: string) => {
    params[key] = val;
    params[key + '_end'] = val + '￿';
    return `(g.${col} >= @${key} AND g.${col} < @${key}_end)`;
  };
  if (q.player) where.push(`(${nameClause('white', 'pw', q.player)} OR ${nameClause('black', 'pb', q.player)})`);
  if (q.white) where.push(nameClause('white', 'w', q.white));
  if (q.black) where.push(nameClause('black', 'b', q.black));
  if (q.vs) {
    const [a, b] = q.vs;
    where.push(`((${nameClause('white', 'v1w', a)} AND ${nameClause('black', 'v1b', b)})
              OR (${nameClause('white', 'v2w', b)} AND ${nameClause('black', 'v2b', a)}))`);
  }
  if (q.eco) { params.eco = q.eco + '%'; where.push('g.eco LIKE @eco'); }
  if (q.yearMin) { params.ymin = q.yearMin; where.push('g.year >= @ymin'); }
  if (q.yearMax) { params.ymax = q.yearMax; where.push('g.year <= @ymax'); }
  if (q.minElo) { params.elo = q.minElo; where.push('g.white_elo >= @elo AND g.black_elo >= @elo'); }
  if (q.result) { params.res = q.result; where.push('g.result = @res'); }
  if (q.plyMin) { params.plymin = q.plyMin; where.push('g.ply >= @plymin'); }
  if (q.plyMax) { params.plymax = q.plyMax; where.push('g.ply <= @plymax'); }

  if (q.startsWith?.length) {
    params.swx = q.startsWith.join(' ');
    params.sw = params.swx + ' %';
    where.push('(m.san = @swx OR m.san LIKE @sw)');
  }
  const joins: string[] = [];
  if (q.tag) joins.push('JOIN tags t ON t.game_id = g.id');
  if (q.startsWith?.length) joins.push('JOIN moves m ON m.game_id = g.id');
  const join = joins.join(' ');
  if (q.tag) { params.tag = q.tag; where.push('t.tag = @tag'); }

  const narrowed = !!(q.player || q.white || q.black || q.vs || q.tag || q.eco || q.startsWith);
  const order = {
    longest: 'g.ply DESC', shortest: 'g.ply ASC', oldest: 'g.year ASC', newest: 'g.year DESC',
    elo: 'COALESCE(MIN(g.white_elo, g.black_elo), 0) DESC, g.year DESC',
  }[q.order ?? (narrowed ? 'elo' : 'newest')];
  params.lim = Math.min(q.limit ?? 25, 500);
  params.off = q.offset ?? 0;

  const sql = `SELECT g.id, g.white, g.black, g.result, g.event, g.site, g.date, g.year, g.round,
      g.white_elo, g.black_elo, g.eco, g.ply FROM games g ${join}
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY ${order} LIMIT @lim OFFSET @off`;
  return db.prepare(sql).all(params) as MasterGame[];
}

export function getGame(id: string): MasterGame | null {
  const db = masters();
  if (!db) return null;
  const row = db.prepare(
    'SELECT g.*, m.san AS san FROM games g JOIN moves m ON m.game_id = g.id WHERE g.id = ?',
  ).get(id) as MasterGame | undefined;
  return row ?? null;
}

export function gameTags(id: string): string[] {
  const db = masters();
  if (!db) return [];
  return (db.prepare('SELECT tag FROM tags WHERE game_id = ?').all(id) as { tag: string }[]).map((r) => r.tag);
}

export interface ReplayedGame {
  san: string[];

  fens: string[];
  legal: boolean;

  badAt?: number;
}

export function replay(sanText: string | string[]): ReplayedGame {
  const san = Array.isArray(sanText) ? sanText : sanText.split(/\s+/).filter(Boolean);
  const c = new Chess();
  const fens = [c.fen()];
  const clean: string[] = [];
  for (let i = 0; i < san.length; i++) {
    try { c.move(san[i]); } catch { return { san: clean, fens, legal: false, badAt: i }; }
    clean.push(san[i]);
    fens.push(c.fen());
  }
  return { san: clean, fens, legal: true };
}

export function fenAtPly(game: MasterGame, ply: number): string | null {
  const r = replay(game.san);
  if (!r.legal || ply < 1 || ply > r.fens.length) return null;
  return r.fens[ply - 1];
}

export function describe(g: MasterGame): string {
  const who = `${g.white}, ${g.black}`;
  const where = [g.event, g.site].filter(Boolean).join(', ');
  const when = g.date && g.date !== '????.??.??' ? g.date.replace(/\.\?\?/g, '').replace(/\./g, '.') : (g.year ?? '');
  return `${who}, ${where || '?'} ${when} (${g.result})`;
}
