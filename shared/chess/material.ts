import { Chess } from 'chess.js';
import { parseFen, idxOf, VALUE, type Color, type Cells, attackersOn, other } from './attackgraph';
import { bestCaptureOn } from './see';

const MAT: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };

export function materialBalance(fen: string): number {
  let bal = 0;
  for (const ch of fen.split(' ')[0]) {
    const v = MAT[ch.toLowerCase()];
    if (v) bal += ch === ch.toLowerCase() ? -v : v;
  }
  return bal;
}

function advantage(cells: Cells, us: Color): number {
  let adv = 0;
  for (const p of cells) if (p && p.type !== 'k') adv += (p.color === us ? 1 : -1) * MAT[p.type];
  return adv;
}

export interface MaterialLine {

  side: Color;

  base: number;

  end: number;

  max: number;

  delta: number;

  swing: number;

  plies: number;
  legal: boolean;

  mate: { by: Color; plies: number } | null;

  haircut: number;

  path: number[];
}

export interface MaterialOptions { quiesce?: boolean }

export function materialAfterLine(fen: string, sans: string[], opts: MaterialOptions = {}): MaterialLine {
  const quiesce = opts.quiesce !== false;
  let chess: Chess;
  try { chess = new Chess(fen); } catch {
    return { side: 'w', base: 0, end: 0, max: 0, delta: 0, swing: 0, plies: 0, legal: false, mate: null, haircut: 0, path: [] };
  }
  const us = chess.turn();
  const base = advantage(parseFen(fen).cells, us);
  let max = base;
  let plies = 0;
  let legal = true;
  let lastTo: string | null = null;
  let mate: MaterialLine['mate'] = null;
  const path: number[] = [];
  for (const s of sans) {
    try {
      const mv = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(s)
        ? chess.move({ from: s.slice(0, 2), to: s.slice(2, 4), promotion: s[4] })
        : chess.move(s);
      lastTo = mv.to;
    } catch { legal = false; break; }
    plies++;
    const adv = advantage(parseFen(chess.fen()).cells, us);
    path.push(adv);
    if (plies % 2 === 0) max = Math.max(max, adv);
    if (chess.isCheckmate()) { mate = { by: plies % 2 === 1 ? us : other(us), plies }; break; }
  }
  let end = advantage(parseFen(chess.fen()).cells, us);
  let haircut = 0;
  if (!mate && lastTo && plies > 0) {
    const cells = parseFen(chess.fen()).cells;
    const sq = idxOf(lastTo);
    const moved = cells[sq];
    if (quiesce) {
      const toMove = chess.turn();
      if (moved && moved.color !== toMove) {
        const best = bestCaptureOn(cells, sq);
        if (best && best.see > 0) haircut = toMove === us ? best.see : -best.see;
      }
    } else if (plies % 2 === 1 && moved) {
      const atk = attackersOn(cells, sq, other(us));
      if (atk.length) {
        const minAtk = Math.min(...atk.map((a) => VALUE[a.piece]));
        const defended = attackersOn(cells, sq, us).length > 0;
        if (!defended || minAtk < VALUE[moved.type]) haircut = -MAT[moved.type];
      }
    }
  }
  end += haircut;

  if (plies % 2 === 1 && !mate) max = Math.max(max, end);
  return { side: us, base, end, max, delta: end - base, swing: max - base, plies, legal, mate, haircut, path };
}
