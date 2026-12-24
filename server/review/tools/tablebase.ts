import { Chess } from 'chess.js';
import type { Fact, ToolLine, ToolScore } from '../../../shared/claims';
import type { TbResult } from '../../tablebase/types';
import { fenKey } from '../../engine/budget';
import { CLIENT_NAME as UA } from '../../net/client';
import type { ToolDef, ToolEnv } from './index';

export const LOCAL_MAX_MEN = 5;
export const TB_MAX_MEN = 7;

export const menOf = (fen: string): number => (fen.split(' ')[0].match(/[a-zA-Z]/g) || []).length;
const castles = (fen: string): boolean => (fen.split(' ')[2] ?? '-') !== '-';

const WDL: Record<string, -2 | -1 | 0 | 1 | 2> = {
  win: 2, 'maybe-win': 2, 'cursed-win': 1, draw: 0, 'blessed-loss': -1, 'maybe-loss': -2, loss: -2,
};
const FLIP: Record<string, string> = {
  win: 'loss', loss: 'win', 'cursed-win': 'blessed-loss', 'blessed-loss': 'cursed-win',
  'maybe-win': 'maybe-loss', 'maybe-loss': 'maybe-win', draw: 'draw', unknown: 'unknown',
};

export function wdlOf(category: string): -2 | -1 | 0 | 1 | 2 | null {
  return category in WDL ? WDL[category] : null;
}

export function moverWdl(childCategory: string): -2 | -1 | 0 | 1 | 2 | null {
  return wdlOf(FLIP[childCategory] ?? 'unknown');
}

export function tbEligible(fen: string): boolean {
  return menOf(fen) <= TB_MAX_MEN && !castles(fen);
}

async function lichessProbe(fen: string, env: ToolEnv): Promise<TbResult | null> {
  if (env.offline?.()) return null;
  try {
    const res = await fetch(`https://tablebase.lichess.ovh/standard?fen=${encodeURIComponent(fen)}`, {
      headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as TbResult;
    return Array.isArray(j.moves) ? j : null;
  } catch { return null; }
}

export async function probeTb(fen: string, env: ToolEnv): Promise<{ result: TbResult; source: 'local' | 'lichess' | 'cache' } | null> {
  if (!tbEligible(fen)) return null;
  const key = `tb1|${fenKey(fen)}`;
  const hit = env.cache?.get(key);
  if (hit) {
    try { const p = JSON.parse(hit) as { result: TbResult }; if (Array.isArray(p.result?.moves)) return { result: p.result, source: 'cache' }; } catch {  }
  }
  let result: TbResult | null = null;
  let source: 'local' | 'lichess' = 'local';
  if (env.tb) result = await env.tb(fen);
  else if (menOf(fen) <= LOCAL_MAX_MEN) {
    const { probeLocal } = await import('../../tablebase/local');
    result = await probeLocal(fen);
  }
  if (!result && menOf(fen) > LOCAL_MAX_MEN) { result = await lichessProbe(fen, env); source = 'lichess'; }
  if (!result || !Array.isArray(result.moves)) return null;
  env.cache?.put(key, JSON.stringify({ result, source }), (env.now ?? Date.now)());
  return { result, source };
}

function keepers(r: TbResult): number {
  if (!r.moves.length) return 0;
  const best = moverWdl(r.moves[0].category);
  return r.moves.filter((m) => moverWdl(m.category) === best).length;
}

export interface TbLine { line: ToolLine; fact: Fact; result: TbResult; source: string }

export async function tbLine(fen: string, id: string, env: ToolEnv, plies = 8): Promise<TbLine | null> {
  const root = await probeTb(fen, env);
  if (!root) return null;
  const wdl = wdlOf(root.result.category);
  if (wdl === null) return null;
  const sans: string[] = [];
  let forced = 0;
  let stillForced = true;
  const c = new Chess(fen);
  let cur: TbResult | null = root.result;
  for (let i = 0; i < plies && cur && cur.moves.length; i++) {
    const mv = cur.moves[0];

    if (i > 0 && i % 2 === 0 && keepers(cur) > 1) stillForced = false;
    try { c.move({ from: mv.uci.slice(0, 2), to: mv.uci.slice(2, 4), promotion: mv.uci[4] }); } catch { break; }
    sans.push(mv.san);
    if (stillForced) forced = i + 1;
    if (c.isGameOver()) break;
    const next: { result: TbResult } | null = menOf(c.fen()) <= LOCAL_MAX_MEN ? await probeTb(c.fen(), env) : null;
    cur = next ? next.result : null;
  }
  if (forced % 2 === 0 && forced > 0) forced -= 1;
  const parts = fen.split(' ');
  const score: ToolScore = { k: 'tb', wdl };
  return {
    line: {
      id: `${id}.L1`, fromFen: fen, startMoveNo: Number(parts[5] ?? 1) || 1, startColor: parts[1] === 'b' ? 'b' : 'w',
      sans, forcedPrefix: Math.max(sans.length ? 1 : 0, forced), score, budget: { depth: 99, source: 'tablebase' },
    },
    fact: { id, type: 'tb', fen, wdl, dtz: root.result.dtz ?? null },
    result: root.result,
    source: root.source,
  };
}

export const TB_WORDS: Record<number, string> = { 2: 'win', 1: 'cursed win (a draw under the 50 move rule)', 0: 'draw', [-1]: 'blessed loss (a draw under the 50 move rule)', [-2]: 'loss' };

export const tablebaseTool: ToolDef = {
  name: 'tablebase',
  prefix: 'tb',
  description: 'Exact tablebase verdict for a position with 7 men or fewer and no castling rights: win, draw or loss for the side to move, distance to zeroing, and every legal move with its result. Up to 5 men answers offline.',
  inputSchema: {
    type: 'object',
    properties: {
      ply: { type: 'integer', minimum: 1, description: 'game ply: the position before that move' },
      fen: { type: 'string', description: 'a FEN, instead of a game ply' },
    },
    additionalProperties: false,
  },
  async run(input, env, id) {
    const fen = env.resolveFen(input);
    if (!tbEligible(fen)) return env.fail(id, 'tablebase', fen, `the tablebase covers 7 men or fewer with no castling rights; this position has ${menOf(fen)} men`);
    const t = await tbLine(fen, id, env);
    if (!t) return env.fail(id, 'tablebase', fen, menOf(fen) > LOCAL_MAX_MEN ? 'no tablebase answer (6 and 7 men need the network)' : 'no tablebase answer');
    const stm = fen.split(' ')[1] === 'b' ? 'Black' : 'White';
    const moves = t.result.moves.slice(0, 8).map((m) => ({ san: m.san, result: TB_WORDS[moverWdl(m.category) ?? 0] ?? m.category, dtz: m.dtz }));
    return {
      id, tool: 'tablebase', ok: true, fen,
      output: {
        id, fen, sideToMove: stm, men: menOf(fen),
        verdict: `${TB_WORDS[t.fact.type === 'tb' ? t.fact.wdl : 0]} for ${stm} (side to move)`,
        dtz: t.result.dtz, source: t.source,
        bestLine: { id: t.line.id, sans: t.line.sans, forced: t.line.forcedPrefix },
        moves,
      },
      facts: [t.fact], lines: [t.line],
      fields: { men: menOf(fen), ...(t.result.dtz != null ? { dtz: Math.abs(t.result.dtz) } : {}) },
      evalOf: { fen, score: t.line.score, depth: 99 },
      ms: 0,
    };
  },
};
