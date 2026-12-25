import { Chess } from 'chess.js';
import { MODEL } from '../../shared/parity/model';
import { expectedPoints } from '../../shared/parity/expected';
import type { PlayAnswer } from '../../shared/endgames';
import { judge } from '../judge';
import { LIVE } from '../endgames/know';
import { currentRapidRating } from '../model/session/context';

export const MOVES = 10;
const uciMove = (u: string) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
const pct = (v: number): string => `${Math.round(100 * v)}%`;

export const bestLine = async (q: { start: string; moves: string[] }): Promise<string[]> => { const c = new Chess(q.start); for (const m of q.moves) c.move(uciMove(m)); return (await LIVE.search(c.fen())).pv; };

export async function playOn(q: { start: string; moves: string[]; uci?: string }): Promise<PlayAnswer> {
  const c = new Chess(q.start), rating = currentRapidRating();
  for (const m of q.moves) c.move(uciMove(m));
  let worth: number | null = null, his = Math.floor(q.moves.length / 2);
  if (q.uci) {
    const fen = c.fen(), j = await judge({ fen, uci: q.uci, rating });
    if (j.illegal) throw new Error('not a move here');
    const m = c.move(uciMove(q.uci));
    his++;
    if (!j.unavailable && j.loss !== null && j.loss >= MODEL.lines.mistake) {
      return { ok: false, by: 'engine', slip: { title: `${m.san} gives too much away`, body: `Expected score ${pct(j.before!)} with the best move, ${pct(j.after!)} after this one.`, reply: j.reply?.[0] } };
    }
    worth = j.after;
  }
  const over = () => (c.isCheckmate() ? 'mate' : c.isGameOver() ? 'draw' : null);
  if (over()) return { ok: true, by: 'engine', end: over() === 'mate' ? { how: 'mate', title: 'Checkmate' } : { how: 'draw', title: 'The game is a draw' } };
  if (his >= MOVES) return stands(c.fen(), worth, rating);
  const reply = await LIVE.weaker(c.fen(), rating);
  c.move(uciMove(reply));
  if (over()) return { ok: true, by: 'engine', reply, end: over() === 'mate' ? { how: 'mate', title: 'You are mated' } : { how: 'draw', title: 'The game is a draw' } };
  return { ok: true, by: 'engine', reply };
}

async function stands(fen: string, worth: number | null, rating: number): Promise<PlayAnswer> {
  if (worth === null) { const seen = await LIVE.search(fen).catch(() => null); if (seen) worth = 1 - expectedPoints(seen.cp, rating); }
  return { ok: true, by: 'engine', end: { how: 'other', title: 'Ten moves played', body: worth === null ? undefined : `Your expected score is ${pct(worth)} here.` } };
}
