import { db } from '../db/index';
import { fenKey } from '../engine/budget';
import { sharedPool } from '../engine/pool';
import { askLocal, probeLocal } from '../tablebase/local';
import { probeLichess } from '../tablebase/lichess';
import type { TbResult } from '../tablebase/types';
import type { EndgameGoal } from '../../shared/endgames';

export const ENDING_NODES = 1_000_000;
const MATE_CP = 100_000;
export const men = (fen: string): number => (fen.split(' ')[0].match(/[a-z]/gi) ?? []).length;

export interface Seen {  cp: number; pv: string[] }
export type Style = 'stubborn' | 'tricky' | 'random';
export interface Know {

  table(fen: string): Promise<TbResult | null>;

  search(fen: string): Promise<Seen>;

  replies(q: { fen: string; goal: 'W' | 'H'; seen: string[]; style: Style }): Promise<string[] | null>;

  line(q: { fen: string; goal: EndgameGoal; seen?: string[]; mate?: boolean; cap: number }): Promise<string[] | null>;

  reached(fen: string): Promise<Array<'L' | 'P'>>;

  weaker(fen: string, elo: number): Promise<string>;
}

const KEY = `e1|n${ENDING_NODES}`;
async function search(fen: string): Promise<Seen> {
  const key = `${KEY}|${fenKey(fen)}`;
  const hit = db.prepare('SELECT payload FROM engine_cache WHERE key = ?').pluck().get(key) as string | undefined;
  if (hit) { try { return JSON.parse(hit) as Seen; } catch {  } }
  const [top] = await sharedPool().with((e) => e.evaluate(fen, { nodes: ENDING_NODES, movetime: 4_000 }));
  if (!top?.bestMove || top.bestMove === '(none)') throw new Error('Stockfish has no move');
  const seen = { cp: top.mate !== null ? (top.mate > 0 ? MATE_CP - top.mate : -MATE_CP - top.mate) : top.cp ?? 0, pv: (top.pv?.length ? top.pv : [top.bestMove]).slice(0, 16) };
  db.prepare('INSERT OR REPLACE INTO engine_cache (key, payload, created_ts) VALUES (?, ?, ?)').run(key, JSON.stringify(seen), Date.now());
  return seen;
}

const ELO: [number, number] = [1_320, 3_190];

export const LIVE: Know = {
  table: async (fen) => (men(fen) <= 5 ? await probeLocal(fen) : men(fen) <= 7 ? await probeLichess(fen) : null),
  search,
  replies: async (q) => (await askLocal<{ moves: string[] }>({ op: 'reply', ...q }))?.moves ?? null,
  line: async (q) => (men(q.fen) > 5 ? null : (await askLocal<{ moves: string[] }>({ op: 'line', ...q }))?.moves ?? null),
  reached: async (fen) => (men(fen) !== 5 ? [] : (await askLocal<{ reached: Array<'L' | 'P'> }>({ op: 'reached', goal: 'W', fen }))?.reached ?? []),
  weaker: (fen, elo) => sharedPool().with(async (e) => {
    e.setOption('UCI_Elo', Math.max(ELO[0], Math.min(ELO[1], Math.round(elo))));
    e.setOption('UCI_LimitStrength', 'true');
    try { return (await e.evaluate(fen, { nodes: 400_000, movetime: 800, useSelectedMove: true }))[0].bestMove; } finally { e.setOption('UCI_LimitStrength', 'false'); }
  }),
};
