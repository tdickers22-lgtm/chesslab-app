import { Chess } from 'chess.js';
import { refusedText } from '../lib/reviewRules';
import type { Judgement } from '../../../shared/types';

export interface Said { tone?: 'right' | 'wrong'; title: string; body?: string }

export const moveOf = (uci: string) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
export function played(fen: string, uci: string): { fen: string; san: string; last: [string, string]; mate: boolean; over: boolean } | null {
  try {
    const c = new Chess(fen), m = c.move(moveOf(uci));
    return { fen: c.fen(), san: m.san, last: [m.from, m.to], mate: c.isCheckmate(), over: c.isGameOver() };
  } catch { return null; }
}
const sanOf = (fen: string, uci: string | null | undefined): string | null => (uci ? played(fen, uci)?.san ?? null : null);
export const pct = (v: number): string => `${Math.round(v * 100)}%`;

export function wrongSaid(fen: string, san: string, j: Judgement | null): Said {
  const title = `Not ${san}`;
  if (!j || j.unavailable || !j.played) return { tone: 'wrong', title };
  if (j.verdict !== 'wrong') return { tone: 'wrong', title, body: 'It is a good move too, but your setting asks for the one of the puzzle.' };
  const after = played(fen, j.played);
  if (!after) return { tone: 'wrong', title };
  if (after.over && !after.mate) return { tone: 'wrong', title, body: 'That is a draw at once.' };
  const reply = j.reply?.length ? sanOf(after.fen, j.reply[0]) : null;
  const first = refusedText(san, after.fen, reply, j.idea).slice(title.length + 1).trim();
  return { tone: 'wrong', title, body: [first, costSaid(j)].filter(Boolean).join(' ') || undefined };
}
function costSaid(j: Judgement): string {
  if (j.before === null || j.after === null) return '';
  if (j.source === 'tablebase') return j.before === 1 ? (j.after === 0 ? 'The win is gone and this is lost.' : 'The win is gone, this is a draw.') : 'The draw is gone, this is lost.';
  return `Expected score ${pct(j.before)} with the best move, ${pct(j.after)} after this one.`;
}

export function equalSaid(fen: string, san: string, j: Judgement, stored: string | null): Said {
  if (san.endsWith('#')) return { tone: 'right', title: 'Checkmate' };
  const best = sanOf(fen, stored) ?? sanOf(fen, j.bestUci);
  if (j.source === 'tablebase') return { tone: 'right', title: j.before === 1 ? `${san} wins` : j.before === 0 ? `${san} is as good as any, this is lost` : `${san} holds the draw` };
  if (j.verdict === 'best' && !stored) return { tone: 'right', title: `${san} is the best move` };
  return { tone: 'right', title: best && best !== san ? `${san} is as good as ${best}` : `${san} is right` };
}

export const playableSaid = (san: string, j: Judgement): Said =>
  (j.missedMate ? { title: `${san} wins, but there is a mate in ${j.missedMate}`, body: 'Look again. Nothing is marked.' } : { title: `${san} is good, but there is something better`, body: 'Look again. Nothing is marked.' });

export function typedMove(fen: string, raw: string): { from: string; to: string; promotion?: string } | null {
  let s = raw.trim();
  if (!s) return null;
  if (/^[o0]([-\s]?[o0]){1,2}$/i.test(s)) s = s.replace(/[^o0]/gi, '').length > 2 ? 'O-O-O' : 'O-O';
  const tries: Array<string | ReturnType<typeof moveOf>> = [];
  const squares = s.toLowerCase().replace(/[-\sx]/g, '').match(/^([a-h][1-8])([a-h][1-8])=?([qrbn])?$/);
  if (squares) tries.push({ from: squares[1], to: squares[2], promotion: squares[3] }, { from: squares[1], to: squares[2], promotion: 'q' });
  const big = s.replace(/=?([qrbn])$/i, (all, p: string, at: number) => (/^[a-h].*[18]$/i.test(s.slice(0, at)) ? `=${p.toUpperCase()}` : all));
  for (const t of [s, big]) tries.push(t, t[0].toUpperCase() + t.slice(1), t.toLowerCase());
  for (const t of tries) {
    try { const m = new Chess(fen).move(t as string); return { from: m.from, to: m.to, promotion: m.promotion }; } catch {  }
  }
  return null;
}
