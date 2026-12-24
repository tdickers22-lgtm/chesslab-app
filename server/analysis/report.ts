import { gamePhases, phaseAt, type PhaseSpan } from './phase';
import { emptyCounts, type MoveClass } from './classify';
import type { PlyClass } from './labels';
import { MODEL } from '../../shared/parity/model';
import { accuracyAtLoss, accuracyOf, type SideMove } from '../../shared/parity/accuracy';
import { gameRating, ratingBasis, type GameRating, type RatingNote } from '../../shared/parity/rating';
import type { Phase } from '../../shared/types';

export type { PhaseSpan, GameRating, RatingNote };

export interface PhaseReport {

  accuracy: number | null;

  moves: number;

  grade: MoveClass | null;
}

export interface PlayerReport {
  accuracy: number | null;

  theirAccuracy: number | null;

  counts: Record<MoveClass, number>;
  phases: Record<Phase, PhaseReport>;

  gameRating: (GameRating & { basis: string }) | null;
  gameRatingNote: RatingNote | null;

  accuracyRank: AccuracyRank | null;
}

export interface AccuracyRank {

  percentile: number;

  games: number;
  timeClass: string;
}

export const RANK_MIN_GAMES = 30;

export function accuracyPercentile(value: number | null, others: number[]): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const xs = others.filter(Number.isFinite);
  if (xs.length < RANK_MIN_GAMES) return null;
  let below = 0, ties = 0;
  for (const x of xs) { if (x < value) below++; else if (x === value) ties++; }
  return Math.round(((below + ties / 2) / xs.length) * 100);
}

export interface GameReport {
  players: { user: PlayerReport; opp: PlayerReport };

  phases: PhaseSpan[];
}

export const PHASE_GRADE_MIN_MOVES = 3;

const { excellent, inaccuracy, mistake, blunder } = MODEL.lines;

export const phaseGradeCuts = (rating?: number | null): ReadonlyArray<{ grade: MoveClass; above: number }> =>
  ([['best', excellent / 2], ['excellent', excellent], ['good', inaccuracy], ['inaccuracy', mistake], ['mistake', blunder]] as const)
    .map(([grade, loss]) => ({ grade, above: accuracyAtLoss(loss, rating) }));

export function phaseGrade(accuracy: number | null, moves: number, allBook = false, rating?: number | null): MoveClass | null {
  if (accuracy === null || !Number.isFinite(accuracy) || moves < PHASE_GRADE_MIN_MOVES) return null;
  if (allBook) return 'book';
  for (const c of phaseGradeCuts(rating)) if (accuracy > c.above) return c.grade;
  return 'blunder';
}

const PHASES: Phase[] = ['opening', 'middlegame', 'endgame'];

export interface ReportEvalRow { ply: number; cp: number; bestMove?: string | null }

export function sideMoves(rows: readonly ReportEvalRow[], played: readonly string[], side: 'white' | 'black', first: 'white' | 'black' = 'white'): { moves: SideMove[]; plies: number[] } {
  const by = new Map(rows.filter((r) => Number.isFinite(r.cp)).map((r) => [r.ply, r]));
  const sign = side === 'white' ? 1 : -1, moves: SideMove[] = [], plies: number[] = [];
  for (let ply = side === first ? 1 : 2; ply <= played.length; ply += 2) {
    const a = by.get(ply), b = by.get(ply + 1);
    if (!a || !b) continue;
    moves.push({ before: sign * a.cp, after: sign * b.cp, best: !!a.bestMove && a.bestMove === played[ply - 1] });
    plies.push(ply);
  }
  return { moves, plies };
}

export function storedAccuracy(rows: readonly ReportEvalRow[], played: readonly string[], side: 'white' | 'black', rating: number | null, first: 'white' | 'black' = 'white'): number | null {
  return rows.length < 4 ? null : accuracyOf(sideMoves(rows, played, side, first).moves, rating);
}

export interface ReportInput {

  color: 'white' | 'black';
  timeClass: string | null;

  analysed: boolean;

  fensBefore: string[];

  played: string[];

  evalRows: ReportEvalRow[];

  moves: PlyClass[];

  ratings: { white: number | null; black: number | null };

  theirs?: { white: number | null; black: number | null };

  rated?: boolean;

  accuracyHistory?: number[];
}

function playerReport(side: 'white' | 'black', input: ReportInput, spans: PhaseSpan[], isUser: boolean): PlayerReport {
  const first = input.fensBefore[0]?.split(' ')[1] === 'b' ? 'black' : 'white';
  const own = input.ratings[side], other = input.ratings[side === 'white' ? 'black' : 'white'];
  const counts = emptyCounts();
  const byPhase = new Map<Phase, PlyClass[]>(PHASES.map((p) => [p, []]));
  for (const m of input.moves) {
    if ((m.ply % 2 === 1) !== (side === first)) continue;
    counts[m.cls]++;
    const ph = phaseAt(spans, m.ply);
    if (ph) byPhase.get(ph)!.push(m);
  }
  const enough = input.analysed && input.evalRows.length >= 4;
  const { moves, plies } = enough ? sideMoves(input.evalRows, input.played, side, first) : { moves: [], plies: [] };
  const phases = {} as Record<Phase, PhaseReport>;
  for (const ph of PHASES) {
    const ms = byPhase.get(ph)!;
    const accuracy = ms.length ? accuracyOf(moves, own, (i) => phaseAt(spans, plies[i]) === ph) : null;
    phases[ph] = { accuracy, moves: ms.length, grade: phaseGrade(accuracy, ms.length, ms.length > 0 && ms.every((m) => m.cls === 'book'), own) };
  }
  const accuracy = accuracyOf(moves, own), theirs = input.theirs?.[side] ?? null;
  const { rating, note } = !input.analysed ? { rating: null, note: { code: 'not-analysed' as const, text: 'Analyse the game to see a game rating.' } }
    : gameRating({ moves, own, opponent: other, timeClass: input.timeClass, theirs, rated: input.rated });
  const percentile = isUser && input.timeClass && input.accuracyHistory ? accuracyPercentile(accuracy, input.accuracyHistory) : null;
  return {
    accuracy, theirAccuracy: theirs, counts, phases,
    gameRating: rating && { ...rating, basis: ratingBasis(rating) },
    gameRatingNote: note,
    accuracyRank: percentile === null ? null : { percentile, games: input.accuracyHistory!.filter(Number.isFinite).length, timeClass: input.timeClass! },
  };
}

export function buildGameReport(input: ReportInput): GameReport {
  const spans = gamePhases(input.fensBefore);
  const opp = input.color === 'white' ? 'black' : 'white';
  return { players: { user: playerReport(input.color, input, spans, true), opp: playerReport(opp, input, spans, false) }, phases: spans };
}
