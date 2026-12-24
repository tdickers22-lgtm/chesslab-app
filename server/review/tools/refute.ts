import { Chess } from 'chess.js';
import type { Fact, ToolLine, ToolScore } from '../../../shared/claims';
import { materialAfterLine } from '../../../shared/chess/material';
import { analyse, esOf, ratingIn, evalFact, evalText, lineOutput, sideName, toolLine, turnOf } from './evaluate';
import type { ToolDef, ToolEnv } from './index';

export function negateScore(s: ToolScore): ToolScore {
  if (s.k === 'cp') return { k: 'cp', cp: -s.cp };
  if (s.k === 'mate') return { k: 'mate', n: s.n, sign: s.sign === 1 ? -1 : 1 };
  return { k: 'tb', wdl: (-s.wdl) as -2 | -1 | 0 | 1 | 2 };
}

export interface Refutation {
  fen: string;
  san: string;
  fenAfter: string;

  line: ToolLine;

  best: ToolLine | null;

  reply: ToolLine | null;
  esBefore: number | null;
  esAfter: number;
  materialSwing: number;
  depth: number;
  source: 'engine' | 'tablebase';
  facts: Fact[];
}

export async function refutation(fen: string, san: string, id: string, env: ToolEnv): Promise<Refutation | null> {
  const c = new Chess(fen);
  let mv;
  try { mv = c.move(san.replace(/[!?]+$/, '')); } catch { return null; }
  const fenAfter = c.fen();
  const facts: Fact[] = [];
  const rootA = await analyse(fen, `${id}.root`, 1, env);
  const best = rootA?.lines[0] ? { ...rootA.lines[0], id: `${id}.best` } : null;
  if (best) facts.push(evalFact(`${id}.root`, fen, best.score, best.budget.depth ?? 0, best.id));
  let reply: ToolLine | null = null;
  let afterScore: ToolScore;
  let depth = rootA?.depth ?? 0;
  let source: 'engine' | 'tablebase' = rootA?.source ?? 'engine';
  if (c.isCheckmate()) afterScore = { k: 'mate', n: 0, sign: -1 };
  else if (c.isDraw()) afterScore = { k: 'cp', cp: 0 };
  else {
    const a = await analyse(fenAfter, `${id}.after`, 1, env);
    if (!a || !a.lines.length) return null;
    reply = { ...a.lines[0], id: `${id}.reply` };
    afterScore = reply.score;
    depth = a.depth;
    source = a.source;
  }
  facts.push(evalFact(id, fenAfter, afterScore, depth, reply?.id));
  const sans = [mv.san, ...(reply?.sans ?? [])];
  const line = toolLine(`${id}.L1`, fen, sans, negateScore(afterScore), depth, 1 + (reply?.forcedPrefix ?? 0));
  const rating = ratingIn(env, turnOf(fen));
  const mat = materialAfterLine(fen, sans.slice(0, line.forcedPrefix), { quiesce: true });
  return {
    fen, san: mv.san, fenAfter, line, best, reply,
    esBefore: best ? esOf(best.score, rating) : null,
    esAfter: 1 - esOf(afterScore, rating),
    materialSwing: mat.legal ? mat.delta : 0,
    depth, source, facts,
  };
}

export const refuteTool: ToolDef = {
  name: 'refute',
  prefix: 'rf',
  description: 'What a move allows: plays the move, then finds the opponent\'s best reply line at depth 18 (tablebase at 5 men or fewer). Returns the line from the position before the move (the move, then the refutation, with its forced prefix), the engine\'s best line there, the mover\'s winning chances with best play and after the move, and the material swing along the forced part. Without a move it refutes the game move at that ply.',
  inputSchema: {
    type: 'object',
    properties: {
      move: { type: 'string', description: 'the move in SAN, e.g. Nf4' },
      ply: { type: 'integer', minimum: 1, description: 'game ply: the position before that move' },
      fen: { type: 'string', description: 'a FEN, instead of a game ply' },
      call: { type: 'string', description: 'the id of an earlier tool call: its position' },
    },
    additionalProperties: false,
  },
  async run(input, env, id) {
    const fen = env.resolveFen(input);
    const inp = input as { move?: string; ply?: number };
    let san = typeof inp.move === 'string' ? inp.move.trim() : '';
    if (!san && Number.isInteger(inp.ply) && env.ctx) san = env.ctx.plies[(inp.ply as number) - 1]?.san ?? '';
    if (!san) return env.fail(id, 'refute', fen, 'name a move (SAN) or a game ply');
    const r = await refutation(fen, san, id, env);
    if (!r) return env.fail(id, 'refute', fen, `${san} is not a legal move in this position`);
    const mover = sideName(turnOf(fen));
    const lines = [r.line, ...(r.best ? [r.best] : []), ...(r.reply ? [r.reply] : [])];
    const fields: Record<string, number> = {
      depth: r.depth,
      esAfter: Math.round(r.esAfter * 100),
      materialSwing: r.materialSwing,
    };
    if (r.esBefore !== null) { fields.esBefore = Math.round(r.esBefore * 100); fields.esLoss = Math.max(0, Math.round((r.esBefore - r.esAfter) * 100)); }
    return {
      id, tool: 'refute', ok: true, fen,
      output: {
        id, fen, move: r.san, mover, source: r.source, depth: r.source === 'tablebase' ? 'tablebase' : r.depth,
        afterMove: { fen: r.fenAfter, eval: evalText(r.line.score, fen, r.source === 'tablebase' ? null : r.depth) },
        line: lineOutput(r.line),
        reply: r.reply ? lineOutput(r.reply) : null,
        engineBest: r.best ? lineOutput(r.best) : null,
        moverWinChancePct: { withBestPlay: fields.esBefore ?? null, afterThisMove: fields.esAfter },
        materialSwingForMover: r.materialSwing,
      },
      facts: r.facts, lines,
      fields,
      evalOf: { fen, score: r.line.score, depth: r.depth },
      ms: 0,
    };
  },
};
