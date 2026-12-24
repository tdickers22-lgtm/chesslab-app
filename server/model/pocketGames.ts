import { db } from '../db/index';
import { gameLabels, movesOf, ratingsOf } from '../analysis/labels';
import { sideMoves, type ReportEvalRow } from '../analysis/report';
import { gameRating, ratingBasis } from '../../shared/parity/rating';
import { parseReviewGame } from '../review/context';
import type { PocketGame } from '../../shared/pocketGame';

type GameRow = Pick<PocketGame, 'id' | 'endTime' | 'timeClass' | 'color' | 'opponent' | 'result' | 'opening' | 'accuracy'>
  & { pgn: string; source: string; analyzed: number; userRating: number | null; oppRating: number | null; theirsWhite: number | null; theirsBlack: number | null };

export async function recentPocketGames(): Promise<PocketGame[]> {
  const games = db.prepare('SELECT id, end_time endTime, time_class timeClass, color, result, '
    + "COALESCE(opp_name,'Unknown') opponent, opening_name opening, accuracy, analyzed, "
    + 'user_rating userRating, opp_rating oppRating, cc_acc_white theirsWhite, cc_acc_black theirsBlack, source, pgn FROM games '
    + "WHERE length(pgn) BETWEEN 1 AND 64000 AND ply_count BETWEEN 1 AND 500 AND color IN ('white','black') "
    + 'ORDER BY end_time DESC LIMIT 24 -- all kinds: his latest games to look at').all() as GameRow[];
  const evals = db.prepare('SELECT ply, cp, best_move bestMove FROM evals WHERE game_id=? AND ply BETWEEN 1 AND ? AND cp IS NOT NULL ORDER BY ply');
  const mistakes = db.prepare('SELECT ply, severity, best_move bestMove FROM counted_mistakes WHERE game_id=? AND ply BETWEEN 1 AND ? ORDER BY ply LIMIT 40');
  const out: PocketGame[] = [];
  for (const row of games) {
    if (out.length >= 20) break;
    await new Promise<void>(resolve => setImmediate(resolve));
    let parsed;
    try { parsed = parseReviewGame(row.pgn); } catch { continue; }
    if (!parsed.hist.length || parsed.hist.length > 500) continue;
    const moves = parsed.hist.map(m => m.from + m.to + (m.promotion ?? ''));
    const positions = row.analyzed ? evals.all(row.id, moves.length+1) as Array<ReportEvalRow & { bestMove: string | null }> : [];
    const known = ratingsOf({ color: row.color, user_rating: row.userRating, opp_rating: row.oppRating });
    const labels = row.analyzed ? gameLabels(row.id, movesOf(parsed.hist), known) : [];
    const first = parsed.hist[0].color === 'b' ? 'black' : 'white';
    const ratings = (['white', 'black'] as const).map((side) => {
      const other = side === 'white' ? 'black' : 'white';
      const { rating } = gameRating({ moves: sideMoves(positions, moves, side, first).moves, own: known[side], opponent: known[other],
        timeClass: row.timeClass, theirs: side === 'white' ? row.theirsWhite : row.theirsBlack });
      return rating && { estimate: rating.estimate, basis: ratingBasis(rating) };
    });

    const special = labels.filter((m) => m.cls === 'brilliant' || m.cls === 'great').map((m) => ({ ply: m.ply, cls: m.cls as 'brilliant' | 'great', reason: m.reason ?? '' }));
    const tricky = labels.filter((m) => m.cls === 'tricky').map((m) => ({ ply: m.ply, reason: m.reason ?? '' }));
    out.push({
      id: row.id, endTime: row.endTime, timeClass: row.timeClass, color: row.color, result: row.result,
      opponent: row.opponent, opening: row.opening, start: parsed.startFen, moves, ratings, players: known,
      accuracy: row.analyzed ? row.accuracy : null,
      highlights: row.analyzed ? special : undefined,
      ...(tricky.length && { tricky }),
      positions: positions.map(({ ply, cp, bestMove }) => ({ ply, cp, bestMove: bestMove || null })),
      mistakes: row.analyzed ? mistakes.all(row.id, moves.length) as PocketGame['mistakes'] : [],
    });
  }
  return out;
}
