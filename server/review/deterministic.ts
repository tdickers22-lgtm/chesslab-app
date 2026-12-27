import { Chess } from 'chess.js';
import type { ToolLine } from '../../shared/claims';
import { classifyLine } from '../analysis/motifs';
import { numberLine } from './context';
import { MODEL } from '../../shared/parity/model';
import { refutation } from './tools/refute';
import { uciOfSan } from './tools/evaluate';
import type { SessionDeps, ToolEnv } from './tools/index';
import type { EngineCard, LineView, ReviewContext } from './types';

const TAG_WORD: Record<string, string> = {
  hangingPiece: 'hanging piece', discoveredAttack: 'discovered attack', backRankMate: 'back rank mate',
  mateIn1: 'mate in one', mateIn2: 'mate in two', mateIn3: 'mate in three', trappedPiece: 'trapped piece',
  rookEndgame: 'rook ending', queenEndgame: 'queen ending', pawnEndgame: 'pawn ending', bishopEndgame: 'bishop ending',
  knightEndgame: 'knight ending', queenRookEndgame: 'queen and rook ending', endgame: 'ending',
};
export const tagWord = (t: string) => TAG_WORD[t] ?? t.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

export function bareEnv(ctx: ReviewContext | null, deps: SessionDeps): ToolEnv {
  return {
    ...deps, ctx, trace: { results: [], calls: [] },
    resolveFen: () => { throw new Error('no position'); },
    fail: (id, tool, fen, error) => ({ id, tool, ok: false, output: { error }, facts: [], lines: [], fen, fields: {}, evalOf: null, error, ms: 0 }),
    lineById: () => null,
  };
}

export function uciLine(fen: string, sans: string[]): string[] {
  const out: string[] = [];
  const c = new Chess(fen);
  for (const s of sans) {
    const u = uciOfSan(c.fen(), s);
    if (!u) break;
    c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    out.push(u);
  }
  return out;
}

export function lineView(l: ToolLine, maxPlies = 10): LineView {
  const sans = l.sans.slice(0, maxPlies);
  return { id: l.id, fromFen: l.fromFen, sans, uci: uciLine(l.fromFen, sans), forcedPrefix: Math.min(l.forcedPrefix, sans.length), text: numberLine(l.fromFen, sans) };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export async function engineCard(ctx: ReviewContext, ply: number, deps: SessionDeps): Promise<EngineCard | null> {
  const t0 = Date.now();
  const p = ctx.plies[ply - 1];
  if (!p) return null;
  const env = bareEnv(ctx, deps);
  const r = await refutation(p.fenBefore, p.san, `card${ply}`, env);
  if (!r) return null;
  const tb = r.source === 'tablebase';
  const src = tb ? 'tablebase' : `depth ${r.depth}`;
  const who = p.isUser ? 'You' : 'Your opponent';
  const whose = p.isUser ? 'Your' : 'Their';
  const played = numberLine(p.fenBefore, [p.san]);
  const sentences: string[] = [`${who} played ${played}.`];
  const loss = r.esBefore !== null ? r.esBefore - r.esAfter : 0;
  const best = r.best;
  const bestFirst = best?.sans[0] ?? null;
  const same = bestFirst !== null && bestFirst.replace(/[+#]$/, '') === r.san.replace(/[+#]$/, '');

  if (r.esBefore !== null) sentences.push(same || pct(r.esBefore) === pct(r.esAfter) ? `${whose} chances stay at ${pct(r.esAfter)} (${src}).` : `${whose} chances: ${pct(r.esBefore)} with the best move, ${pct(r.esAfter)} after this one (${src}).`);
  const lead = sentences.length;
  if (best && bestFirst && !same) {
    const forced = best.sans.slice(0, best.forcedPrefix);
    sentences.push(forced.length > 1
      ? `Best was ${numberLine(p.fenBefore, [bestFirst])}, and the forced line is ${numberLine(p.fenBefore, forced)}.`
      : `Best was ${numberLine(p.fenBefore, [bestFirst])}.`);
  } else if (same) {
    sentences.push(`${played} was the engine's first choice.`);
  }
  const reply = r.reply;
  if (reply && reply.sans.length) {
    const forced = reply.sans.slice(0, Math.max(1, reply.forcedPrefix));
    sentences.push(loss >= MODEL.lines.inaccuracy
      ? `It allows ${numberLine(r.fenAfter, forced)}.`
      : `The engine's reply is ${numberLine(r.fenAfter, forced)}.`);
  } else if (new Chess(r.fenAfter).isCheckmate()) {
    sentences.push('That is checkmate.');
  }
  if (r.materialSwing !== 0 && reply) {
    const n = Math.abs(r.materialSwing);
    sentences.push(`Along that line ${p.isUser ? 'you' : 'they'} ${r.materialSwing < 0 ? 'lose' : 'gain'} ${n} point${n === 1 ? '' : 's'} of material.`);
  }

  let tags = (deps.storedTags?.(ply) ?? []).map((t) => t.replace(/^allowed:/, ''));
  if (!tags.length && reply && loss >= MODEL.lines.inaccuracy) {
    const mate = reply.score.k === 'mate' ? (reply.score.sign > 0 ? reply.score.n : -reply.score.n) : null;
    tags = classifyLine(reply.fromFen, uciLine(reply.fromFen, reply.sans), 8, { mate });
  }
  tags = [...new Set(tags)].filter((t) => !/^(opening|middlegame|advantage|crushing)$/.test(t));
  if (tags.length) sentences.push(`Motifs: ${tags.map(tagWord).join(', ')}.`);
  return {
    ply, moveNo: p.moveNo, mover: p.mover, isUser: p.isUser, played: r.san,
    fenBefore: p.fenBefore, fenAfter: r.fenAfter,
    esBefore: r.esBefore, esAfter: r.esAfter,
    best: { san: bestFirst, line: best ? lineView(best) : null },
    refutation: reply ? lineView(reply) : null,
    materialSwing: reply ? r.materialSwing : null,
    tags, source: src, depth: tb ? 99 : r.depth,
    sentences, lead, ms: Date.now() - t0,
  };
}
