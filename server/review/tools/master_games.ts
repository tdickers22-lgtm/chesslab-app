import type Database from 'better-sqlite3';
import type { Fact } from '../../../shared/claims';
import { numberLine } from '../context';
import type { ToolDef } from './index';
import { Chess } from 'chess.js';

export const ECO_CANDIDATES = 5000;
export const MAX_GAMES = 5;

const bare = (s: string) => s.replace(/[+#!?]+$/g, '');

export interface MasterMatch {
  id: string; white: string; black: string; result: string; event: string | null; year: number | null;
  whiteElo: number | null; blackElo: number | null; eco: string | null;
  shared: number; next: string | null; nextText: string | null;
}

export function longestPrefixGames(mdb: Database.Database, eco: string, sans: string[], limit = MAX_GAMES): MasterMatch[] {
  const rows = mdb.prepare(
    `SELECT g.id, g.white, g.black, g.result, g.event, g.year, g.white_elo AS whiteElo, g.black_elo AS blackElo, g.eco, m.san
       FROM games g JOIN moves m ON m.game_id = g.id
      WHERE g.eco = ? AND COALESCE(g.engine, 0) = 0
      ORDER BY MIN(COALESCE(g.white_elo, 0), COALESCE(g.black_elo, 0)) DESC, g.year DESC
      LIMIT ?`,
  ).all(eco, ECO_CANDIDATES) as Array<Omit<MasterMatch, 'shared' | 'next' | 'nextText'> & { san: string }>;
  const mine = sans.map(bare);
  const scored: MasterMatch[] = [];
  for (const r of rows) {
    const theirs = r.san.trim().split(/\s+/).filter((t) => t && !/^\d+\.+$/.test(t)).map((t) => bare(t.replace(/^\d+\.+/, '')));
    let k = 0;
    while (k < mine.length && k < theirs.length && mine[k] === theirs[k]) k++;
    if (k === 0) continue;
    const { san: _san, ...meta } = r;
    scored.push({ ...meta, shared: k, next: theirs[k] ?? null, nextText: null });
  }
  scored.sort((a, b) => b.shared - a.shared || Math.min(b.whiteElo ?? 0, b.blackElo ?? 0) - Math.min(a.whiteElo ?? 0, a.blackElo ?? 0));
  const out = scored.slice(0, limit);
  for (const m of out) {
    if (!m.next) continue;
    try {
      const c = new Chess();
      for (const s of sans.slice(0, m.shared)) c.move(s);
      const before = c.fen();
      const mv = c.move(m.next);
      m.nextText = numberLine(before, [mv.san]);
    } catch { m.nextText = null; }
  }
  return out;
}

export const masterGamesTool: ToolDef = {
  name: 'master_games',
  prefix: 'mg',
  description: 'Real master games (from a database of about 2.7 million games) that followed his game for the most opening moves: players, year, event, result, how many moves they shared, and the move the master played where the games part ways.',
  inputSchema: {
    type: 'object',
    properties: {
      ply: { type: 'integer', minimum: 1, description: 'only match his game up to this ply (default: the whole game)' },
    },
    additionalProperties: false,
  },
  async run(input, env, id) {
    const ctx = env.ctx;
    if (!ctx) return env.fail(id, 'master_games', null, 'master games need a game');
    if (!ctx.eco) return env.fail(id, 'master_games', null, 'the game has no ECO code');
    const mdb = env.masters?.() ?? null;
    if (!mdb) return env.fail(id, 'master_games', null, 'the master game database is not available');
    const upto = Number.isInteger((input as { ply?: number }).ply) ? Number((input as { ply?: number }).ply) : ctx.plies.length;
    const sans = ctx.plies.slice(0, upto).map((p) => p.san);
    const games = longestPrefixGames(mdb, ctx.eco, sans);
    const facts: Fact[] = [];
    if (games.length && ctx.openingName) facts.push({ id, type: 'opening', name: ctx.openingName, eco: ctx.eco, source: 'master_games' });
    const fields: Record<string, number> = { count: games.length };
    games.forEach((g, i) => { fields[`g${i + 1}.shared`] = g.shared; if (g.year) fields[`g${i + 1}.year`] = g.year; });
    return {
      id, tool: 'master_games', ok: true, fen: null,
      output: {
        id, eco: ctx.eco,
        games: games.map((g, i) => ({
          ref: `g${i + 1}`, white: g.white, black: g.black, result: g.result, event: g.event, year: g.year,
          whiteElo: g.whiteElo, blackElo: g.blackElo, sharedPlies: g.shared,
          masterMoveWhereTheyPart: g.nextText, yourMoveThere: ctx.plies[g.shared] ? ctx.plies[g.shared].san : null,
        })),
      },
      facts, lines: [], fields, evalOf: null, ms: 0,
    };
  },
};
