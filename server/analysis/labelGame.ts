import { Chess } from 'chess.js';
import { labelMoves, type LabelMove, type LabelledMove, type MoveLabel } from '../../shared/parity/labels';
import type { OfferFacts, TrickyFacts } from '../../shared/parity/probe';
import { bookMoves } from './classify';

export interface ProbeFacts { offer?: OfferFacts | null; tricky?: TrickyFacts | null }

export interface PlyClass {
  ply: number;
  cls: MoveLabel;
  bestUci: string;
  playedUci: string;
  isBest: boolean;
  winBefore: number;
  winAfter: number;
  drop: number;

  cpBefore: number;
  cpAfter: number;

  gift?: number;
  reason?: string;
  severity: LabelledMove['severity'];
}

export interface EvalRow { ply: number; cp: number; eval2: number | null; bestMove: string | null }
export interface GameRatings { white: number | null; black: number | null }

export function ratingsOf(g: { color: string; user_rating?: number | null; opp_rating?: number | null }): GameRatings {
  const his = g.user_rating ?? null, theirs = g.opp_rating ?? null;
  return g.color === 'black' ? { white: theirs, black: his } : { white: his, black: theirs };
}

function finalCp(fen: string): number | null {
  try {
    const c = new Chess(fen);
    if (c.isCheckmate()) return c.turn() === 'w' ? -10000 : 10000;
    if (c.isDraw()) return 0;
  } catch {  }
  return null;
}

export interface GameMoves { fens: readonly string[]; ucis: readonly string[] }
export const movesOf = (hist: readonly { before: string; after: string; from: string; to: string; promotion?: string }[]): GameMoves => ({
  fens: hist.length ? [...hist.map((h) => h.before), hist[hist.length - 1].after] : [],
  ucis: hist.map((h) => h.from + h.to + (h.promotion ?? '')),
});

const turn = (fen: string) => (fen.split(' ')[1] === 'b' ? 'b' : 'w');

export function labelInputs({ fens, ucis }: GameMoves, rows: readonly EvalRow[], ratings: GameRatings, probes: ReadonlyMap<number, ProbeFacts> = new Map(), book = bookMoves(fens.slice(1))): LabelMove[] {
  const by = new Map(rows.map((r) => [r.ply, r]));
  return ucis.flatMap((uci, i): LabelMove[] => {
    const row = by.get(i + 1), facts = probes.get(i + 1);
    if (!row || !Number.isFinite(row.cp)) return [];
    return [{
      ply: i + 1, fen: fens[i], uci, previousUci: ucis[i - 1], best: row.bestMove ?? '',
      before: row.cp, after: by.get(i + 2)?.cp ?? finalCp(fens[i + 1]), second: row.eval2, book: book[i],
      rating: turn(fens[i]) === 'w' ? ratings.white : ratings.black, offer: facts?.offer, tricky: facts?.tricky,
    }];
  });
}

export function labelGame(game: GameMoves, rows: readonly EvalRow[], ratings: GameRatings, probes?: ReadonlyMap<number, ProbeFacts>): { moves: PlyClass[]; labels: LabelledMove[] } {
  const input = labelInputs(game, rows, ratings, probes);
  const labels = labelMoves(input);
  const moves = labels.map((l, i): PlyClass => {
    const m = input[i], sign = turn(m.fen) === 'w' ? 1 : -1;
    return {
      ply: l.ply, cls: l.label, bestUci: m.best, playedUci: m.uci, isBest: l.isBest,
      winBefore: 100 * l.before, winAfter: 100 * l.after, drop: 100 * l.loss,
      cpBefore: sign * m.before, cpAfter: sign * (m.after ?? m.before), severity: l.severity,
      ...(l.label === 'miss' && { gift: 100 * l.gift }), ...(l.reason && { reason: l.reason }),
    };
  });
  return { moves, labels };
}
