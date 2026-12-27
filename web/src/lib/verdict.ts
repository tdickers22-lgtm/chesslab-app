import { MODEL } from '../../../shared/parity/model';
import { TB_BAND_MIN } from '../../../shared/score';
import { expectedPoints, ladder, type Ladder, type Rating } from '../../../shared/parity/expected';
import type { LiveSnapshot } from '../../../server/engine/live';

export type LadderClass = Ladder;

export const VERDICT_MIN_DEPTH = 14;

export function ladderClass(drop: number, isBest: boolean): LadderClass {
  return ladder(drop / 100, isBest || drop / 100 <= MODEL.lines.same);
}

const sideOf = (fen: string): 'w' | 'b' => (fen.split(' ')[1] === 'b' ? 'b' : 'w');

export function moverWin(cpWhite: number, mover: 'w' | 'b', rating: Rating): number {
  return 100 * expectedPoints(mover === 'w' ? cpWhite : -cpWhite, rating);
}

export function signedScore(cpWhite: number | null, mate: number | null): string {
  if (mate !== null && mate !== undefined) return `${mate > 0 ? '+' : '-'}M${Math.abs(mate)}`;
  if (cpWhite === null || !Number.isFinite(cpWhite)) return '';
  if (Math.abs(cpWhite) >= TB_BAND_MIN) return cpWhite > 0 ? 'White wins' : 'Black wins';
  const v = cpWhite / 100;
  const r = Math.round(v * 10) / 10;
  if (r === 0) return '0.0';
  return `${r > 0 ? '+' : '-'}${Math.abs(r).toFixed(1)}`;
}

export interface Verdict {
  cls: LadderClass;
  san: string;

  bestSan: string | null;

  bestScore: string | null;

  drop: number;

  depth: number;
}

export function judgeable(s: LiveSnapshot | null | undefined, minDepth = VERDICT_MIN_DEPTH): s is LiveSnapshot {
  if (!s) return false;
  if (s.terminal) return true;
  return s.cpWhite !== null && s.depth >= minDepth && s.lines.length > 0;
}

export function liveVerdict(parent: LiveSnapshot | null | undefined, child: LiveSnapshot | null | undefined, move: { uci: string; san: string }, rating: Rating = null, minDepth = VERDICT_MIN_DEPTH): Verdict | null {
  if (!judgeable(parent, minDepth) || !judgeable(child, minDepth) || parent.terminal) return null;
  const mover = sideOf(parent.fen);
  const top = parent.lines[0];
  const best = top?.pvUci[0] ?? null;
  const isBest = !!best && best === move.uci;
  const before = moverWin(parent.cpWhite ?? 0, mover, rating);
  const after = moverWin(child.cpWhite ?? 0, mover, rating);
  const drop = Math.max(0, before - after);
  const cls = ladderClass(drop, isBest);
  const showBest = !isBest && cls !== 'excellent' && cls !== 'good' && !!top;
  return {
    cls,
    san: move.san,
    bestSan: showBest ? top.pv[0] ?? null : null,
    bestScore: showBest ? signedScore(top.cpWhite, top.mate) : null,
    drop,
    depth: Math.min(parent.depth, child.terminal ? parent.depth : child.depth),
  };
}

export const QUESTION_DEPTH = 18;
const WEAK = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);

export function questions(cls: string, before: LiveSnapshot | null | undefined, after: LiveSnapshot | null | undefined, move: { uci: string; san: string }, rating: Rating, stored: number | null = null): boolean {
  if (cls === 'book') return false;
  const weak = WEAK.has(cls);
  if (!judgeable(before, QUESTION_DEPTH)) {
    if (stored === null || !judgeable(after, QUESTION_DEPTH) || after.cpWhite === null) return false;
    const by = sideOf(after.fen) === 'w' ? 'b' : 'w', lost = expectedPoints(stored, rating) - moverWin(after.cpWhite, by, rating) / 100;
    return weak ? lost < MODEL.lines.inaccuracy : lost >= MODEL.lines.mistake;
  }
  if (before.terminal) return false;
  const mover = sideOf(before.fen);

  const played = before.lines.find((l) => l.pvUci[0] === move.uci), top = before.lines[0];
  if (weak && played && played.cpWhite !== null && top.cpWhite !== null
    && moverWin(top.cpWhite, mover, rating) - moverWin(played.cpWhite, mover, rating) < 100 * MODEL.lines.excellent) return true;
  const v = liveVerdict(before, after, move, rating, QUESTION_DEPTH);
  return !!v && (weak ? v.cls === 'best' || v.cls === 'excellent' || v.cls === 'good' : v.cls === 'mistake' || v.cls === 'blunder');
}

const ARTICLE: Record<LadderClass, string> = {
  best: 'the best move', excellent: 'an excellent move', good: 'a good move',
  inaccuracy: 'an inaccuracy', mistake: 'a mistake', blunder: 'a blunder',
};

export function verdictText(v: Verdict): string {
  const head = `${v.san} is ${ARTICLE[v.cls]}`;
  if (!v.bestSan) return head;
  return `${head}, best was ${v.bestSan}${v.bestScore ? ` (${v.bestScore})` : ''}`;
}

export interface EvalLike { ply: number; cp: number; bestMove: string }

export function provisionalClasses(evals: readonly EvalLike[], played: readonly string[], startFen: string, ratings: Record<'w' | 'b', Rating> = { w: null, b: null }): Map<number, { ply: number; cls: LadderClass }> {
  const by = new Map(evals.map((e) => [e.ply, e]));
  const out = new Map<number, { ply: number; cls: LadderClass }>();
  const blackFirst = sideOf(startFen) === 'b';
  for (let p = 1; p <= played.length; p++) {
    const b = by.get(p);
    const a = by.get(p + 1);
    if (!b || !a || !Number.isFinite(b.cp) || !Number.isFinite(a.cp)) continue;
    const mover: 'w' | 'b' = (p % 2 === 1) !== blackFirst ? 'w' : 'b';
    const drop = Math.max(0, moverWin(b.cp, mover, ratings[mover]) - moverWin(a.cp, mover, ratings[mover]));
    out.set(p, { ply: p, cls: ladderClass(drop, !!b.bestMove && b.bestMove === played[p - 1]) });
  }
  return out;
}
