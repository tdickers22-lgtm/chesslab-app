import { Chess } from 'chess.js';
import type { EngineEval } from '../../../shared/types';
import type { Fact, ToolLine, ToolScore } from '../../../shared/claims';
import { encodeStored, fromEngine, type Score } from '../../../shared/score';
import { expectedPoints, type Rating } from '../../../shared/parity/expected';
import { budget, factEval, FACT_DEPTH, type EngineFact } from '../../engine/budget';
import { LOCAL_MAX_MEN, menOf, tbLine, TB_WORDS, probeTb, moverWdl } from './tablebase';
import type { ToolDef, ToolEnv } from './index';
import type { Side } from '../types';

export const FORCED_MARGIN_CP = Number(process.env.DRILL_UNIQUE_MARGIN_CP || 80);

export const FORCED_MAX_OWN = 3;

export const FORCED_DEPTH = Number(process.env.DRILL_VERIFY_DEPTH || 16);

const FORCED_RESERVE_MS = 4000;
export const LINE_MAX_PLIES = 12;

export const turnOf = (fen: string): 'w' | 'b' => (fen.split(' ')[1] === 'b' ? 'b' : 'w');
export const sideName = (c: 'w' | 'b') => (c === 'w' ? 'White' : 'Black');

export function engineFact(fen: string, depth: number, multipv: number, env: ToolEnv, searchmoves?: string[]): Promise<EngineFact> {
  return factEval(fen, budget(depth, multipv, searchmoves), { run: env.run, cache: env.cache ?? undefined, now: env.now });
}

export function scoreOf(ev: Pick<EngineEval, 'cp' | 'mate'>): ToolScore {
  const s = fromEngine(ev);
  if (s.k === 'tb') return { k: 'tb', wdl: s.wdl };
  return s.k === 'mate' ? { k: 'mate', n: s.n, sign: s.sign } : { k: 'cp', cp: s.cp };
}

export function esOf(s: ToolScore, rating: Rating): number { return expectedPoints(encodeStored(s as Score), rating); }

export const ratingIn = (env: Pick<ToolEnv, 'ctx'>, side: Side): Rating => env.ctx?.ratings?.[side];

export function whiteCpOf(s: ToolScore, fen: string): number | null {
  if (s.k !== 'cp') return null;
  return turnOf(fen) === 'w' ? s.cp : -s.cp;
}

export function whiteEs(s: ToolScore, fen: string, rating: Rating): number {
  const e = esOf(s, rating);
  return turnOf(fen) === 'w' ? e : 1 - e;
}

export function evalText(s: ToolScore, fen: string, depth: number | null): string {
  const stm = turnOf(fen);
  const other = stm === 'w' ? 'b' : 'w';
  const at = depth && depth < 99 ? ` at depth ${depth}` : '';
  if (s.k === 'cp') {
    const w = (stm === 'w' ? s.cp : -s.cp) / 100;
    return `${w > 0 ? '+' : w < 0 ? '-' : ''}${Math.abs(w).toFixed(2)}${at}`;
  }
  if (s.k === 'mate') {
    const winner = s.sign > 0 ? stm : other;
    return s.n === 0 ? `checkmate, ${sideName(winner)} has won` : `mate in ${s.n} for ${sideName(winner)}${at}`;
  }
  if (s.wdl === 0) return 'a tablebase draw';
  const winner = s.wdl > 0 ? stm : other;
  return `a tablebase ${TB_WORDS[Math.abs(s.wdl)]} for ${sideName(winner)}`;
}

export function rankCp(s: ToolScore): number {
  if (s.k === 'cp') return s.cp;
  if (s.k === 'mate') return s.sign > 0 ? 100000 - s.n : -100000 + s.n;
  return s.wdl * 50000;
}

export function sansOf(fen: string, uci: string[], max = LINE_MAX_PLIES): string[] {
  const out: string[] = [];
  let c: Chess;
  try { c = new Chess(fen); } catch { return out; }
  for (const u of uci.slice(0, max)) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)) break;
    try { out.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); } catch { break; }
  }
  return out;
}

export function uciOfSan(fen: string, san: string): string | null {
  try {
    const c = new Chess(fen);
    const m = c.move(san.replace(/[!?]+$/, ''));
    return m.from + m.to + (m.promotion ?? '');
  } catch { return null; }
}

export async function isForced(fen: string, uci: string, env: ToolEnv): Promise<boolean> {
  let c: Chess;
  try { c = new Chess(fen); } catch { return false; }
  const legal = c.moves({ verbose: true });
  if (legal.length <= 1) return true;
  const mv = legal.find((m) => m.from + m.to + (m.promotion ?? '') === uci);
  if (!mv) return false;
  if (mv.san.endsWith('#')) return true;
  if (menOf(fen) <= LOCAL_MAX_MEN) {
    const tb = await probeTb(fen, env);
    if (!tb || !tb.result.moves.length) return false;
    const best = moverWdl(tb.result.moves[0].category);
    const mine = tb.result.moves.find((m) => m.uci === uci);
    const keep = tb.result.moves.filter((m) => moverWdl(m.category) === best);
    return !!mine && keep.length === 1 && keep[0].uci === uci;
  }
  try {
    const f = await engineFact(fen, FORCED_DEPTH, 2, env);
    const [a, b] = f.evals;
    if (!a || a.bestMove !== uci) return false;
    if (!b) return true;
    return rankCp(scoreOf(a)) - rankCp(scoreOf(b)) >= FORCED_MARGIN_CP;
  } catch { return false; }
}

export async function forcedPrefix(fen: string, uci: string[], env: ToolEnv): Promise<number> {
  if (!uci.length) return 0;
  const c = new Chess(fen);
  let kept = 0;
  let own = 0;
  for (let i = 0; i < uci.length && own < FORCED_MAX_OWN; i++) {
    const u = uci[i];

    if (i % 2 === 0 && own >= 1 && env.deadline && Date.now() > env.deadline - FORCED_RESERVE_MS) break;
    if (i % 2 === 0 && own >= 1 && !(await isForced(c.fen(), u, env))) break;
    try { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { break; }
    kept++;
    if (i % 2 === 0) own++;
  }
  if (kept > 1 && kept % 2 === 0) kept--;
  return Math.max(1, kept);
}

export function toolLine(id: string, fen: string, sans: string[], score: ToolScore, depth: number, forced: number): ToolLine {
  const parts = fen.split(' ');
  return {
    id, fromFen: fen, startMoveNo: Number(parts[5] ?? 1) || 1, startColor: parts[1] === 'b' ? 'b' : 'w',
    sans, forcedPrefix: Math.min(sans.length, Math.max(sans.length ? 1 : 0, forced)), score, budget: { depth },
  };
}

export function evalFact(id: string, fen: string, score: ToolScore, depth: number, lineId?: string): Fact {
  return { id, type: 'eval', fen, lineId, score, whiteCp: whiteCpOf(score, fen), depth, men: menOf(fen) };
}

export async function analyse(fen: string, id: string, k: number, env: ToolEnv): Promise<{ lines: ToolLine[]; facts: Fact[]; depth: number; source: 'engine' | 'tablebase' } | null> {
  if (menOf(fen) <= LOCAL_MAX_MEN && (fen.split(' ')[2] ?? '-') === '-') {
    const t = await tbLine(fen, id, env);
    if (t) return { lines: [t.line], facts: [t.fact], depth: 99, source: 'tablebase' };
  }
  let c: Chess;
  try { c = new Chess(fen); } catch { return null; }
  if (c.isGameOver()) return { lines: [], facts: [], depth: 0, source: 'engine' };
  const f = await engineFact(fen, FACT_DEPTH, Math.max(1, Math.min(4, k)), env);
  const lines: ToolLine[] = [];
  for (let i = 0; i < f.evals.length; i++) {
    const ev = f.evals[i];
    const sans = sansOf(fen, ev.pv);
    if (!sans.length) continue;
    const forced = i === 0 ? await forcedPrefix(fen, ev.pv.slice(0, sans.length), env) : 1;
    lines.push(toolLine(`${id}.L${lines.length + 1}`, fen, sans, scoreOf(ev), ev.depth || f.reached, forced));
  }
  const depth = f.reached || FACT_DEPTH;
  const facts: Fact[] = lines.length ? [evalFact(id, fen, lines[0].score, depth, lines[0].id)] : [];
  return { lines, facts, depth, source: 'engine' };
}

export function lineOutput(l: ToolLine) {
  return { id: l.id, sans: l.sans, forced: l.forcedPrefix, eval: evalText(l.score, l.fromFen, l.budget.depth ?? null) };
}

export const evaluateTool: ToolDef = {
  name: 'evaluate',
  prefix: 'ev',
  description: 'Stockfish evaluation of a position at depth 18 (depth only), with its best lines (MultiPV 1 to 4). Each line has an id, its moves in SAN, how many plies are forced, and its evaluation in White\'s view. Positions with 5 men or fewer are answered by the tablebase instead.',
  inputSchema: {
    type: 'object',
    properties: {
      ply: { type: 'integer', minimum: 1, description: 'game ply: the position before that move (ply N+1 is the final position)' },
      fen: { type: 'string', description: 'a FEN, instead of a game ply' },
      call: { type: 'string', description: 'the id of an earlier tool call: its position' },
      lines: { type: 'integer', minimum: 1, maximum: 4, description: 'how many best lines (default 2)' },
    },
    additionalProperties: false,
  },
  async run(input, env, id) {
    const fen = env.resolveFen(input);
    const k = Number.isInteger((input as { lines?: number }).lines) ? Number((input as { lines?: number }).lines) : 2;
    const a = await analyse(fen, id, k, env);
    if (!a) return env.fail(id, 'evaluate', fen, 'not a valid position');
    if (!a.lines.length) return env.fail(id, 'evaluate', fen, 'the game is over in this position');
    const top = a.lines[0];
    const stm = sideName(turnOf(fen)), his = env.ctx && ratingIn(env, env.ctx.userColor);
    return {
      id, tool: 'evaluate', ok: true, fen,
      output: {
        id, fen, sideToMove: stm, source: a.source, depth: a.source === 'tablebase' ? 'tablebase' : a.depth,
        eval: evalText(top.score, fen, a.source === 'tablebase' ? null : a.depth),
        whiteWinChancePct: Math.round(whiteEs(top.score, fen, his) * 100),
        lines: a.lines.map(lineOutput),
      },
      facts: a.facts, lines: a.lines,
      fields: { depth: a.depth, whiteWinChance: Math.round(whiteEs(top.score, fen, his) * 100), lines: a.lines.length },
      evalOf: { fen, score: top.score, depth: a.depth },
      ms: 0,
    };
  },
};
