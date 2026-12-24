import { idxOf, legalMovesOn, parseFen, playOn, VALUE, type Cells, type Color, type ParsedFen, type RawMove } from '../chess/attackgraph';
import { seeMove } from '../chess/see';

export const OFFER_MIN = 2;

export interface Offer {

  piece: 'n' | 'b' | 'r' | 'q';
  square: string;

  net: number;

  takes: string[];
}

const uciOf = (m: RawMove) => m.from + m.to + (m.promotion ?? '');
const after = (pos: ParsedFen, m: RawMove): ParsedFen => {
  const cells = playOn(pos.cells, m);
  const double = m.piece === 'p' && Math.abs(idxOf(m.from) - idxOf(m.to)) === 16;
  return { cells, turn: pos.turn === 'w' ? 'b' : 'w', castling: pos.castling, ep: double ? m.from[0] + (pos.turn === 'w' ? '3' : '6') : null };
};

const taken = (m: RawMove) => (m.captured ? VALUE[m.captured as 'p'] : 0);

function dearest(pos: ParsedFen, replies: readonly RawMove[], gained: number, promoted: string | null): Offer | null {
  const by = new Map<string, Offer>();
  for (const r of replies) {
    if (!r.captured || r.captured === 'p') continue;

    const cheap = r.to === promoted ? VALUE[r.captured as 'q'] - 1 : 0;
    const net = seeMove(pos.cells, idxOf(r.from), idxOf(r.to)) - gained - cheap;
    if (net < OFFER_MIN) continue;
    const o = by.get(r.to) ?? { piece: r.captured as Offer['piece'], square: r.to, net, takes: [] };
    o.net = Math.max(o.net, net);
    o.takes.push(uciOf(r));
    by.set(r.to, o);
  }
  return [...by.values()].sort((a, b) => b.net - a.net)[0] ?? null;
}

const memo = new Map<string, Offer | null>();

export function offered(fen: string, uci: string): Offer | null {
  const key = `${fen}|${uci}`;
  let hit = memo.get(key);
  if (hit === undefined) {
    hit = find(fen, uci);
    if (memo.size > 1000) memo.clear();
    memo.set(key, hit);
  }
  return hit;
}

export const offersItself = (fen: string, uci: string): boolean => offered(fen, uci)?.square === uci.slice(2, 4);

function find(fen: string, uci: string): Offer | null {
  const pos = parseFen(fen);
  const moves = legalMovesOn(pos);
  const mine = moves.find((m) => uciOf(m) === uci);
  if (!mine || moves.length < 2) return null;
  const next = after(pos, mine);
  const offer = dearest(next, legalMovesOn(next), taken(mine), mine.promotion ? mine.to : null);
  if (!offer) return null;

  const safe = moves.some((m) => {
    if (m === mine) return false;
    const then = after(pos, m);
    return !dearest(then, legalMovesOn(then), taken(m), m.promotion ? m.to : null);
  });
  return safe ? offer : null;
}

function balance(cells: Cells, side: Color): number {
  let n = 0;
  for (const p of cells) if (p && p.type !== 'k') n += (p.color === side ? 1 : -1) * VALUE[p.type];
  return n;
}

export type SacrificeVerdict = 'real' | 'mate' | 'returned' | 'short';

export function judgeSacrifice(fen: string, line: readonly string[], own = 2): SacrificeVerdict {
  let pos = parseFen(fen);
  const me = pos.turn;
  const start = balance(pos.cells, me);
  let left = own;
  for (const [i, uci] of line.entries()) {
    const m = legalMovesOn(pos).find((x) => uciOf(x) === uci);
    if (!m) return 'short';
    pos = after(pos, m);
    if (i > 0 && i % 2 === 0) {
      const replies = legalMovesOn(pos);
      if (!replies.length) return 'mate';
      left--;
    }

    if (i > 1 && i % 2 === 1) {
      if (balance(pos.cells, me) - start > -OFFER_MIN) return 'returned';
      if (left <= 0) return 'real';
    }
  }
  return 'short';
}
