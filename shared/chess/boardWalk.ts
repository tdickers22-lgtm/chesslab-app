export type Squares = Int8Array;
export const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
const LETTER: Record<string, number> = { N: KNIGHT, B: BISHOP, R: ROOK, Q: QUEEN, K: KING };
const BACK = [ROOK, KNIGHT, BISHOP, QUEEN, KING, BISHOP, KNIGHT, ROOK];

export function startBoard(): Squares {
  const b = new Int8Array(64);
  for (let f = 0; f < 8; f++) { b[f] = BACK[f]; b[8 + f] = PAWN; b[48 + f] = -PAWN; b[56 + f] = -BACK[f]; }
  return b;
}
export function boardOf(fen: string): Squares {
  const b = new Int8Array(64);
  fen.split(' ')[0].split('/').forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') { f += Number(ch); continue; }
      const up = ch.toUpperCase(), man = up === 'P' ? PAWN : LETTER[up];
      b[(7 - i) * 8 + f++] = ch === up ? man : -man;
    }
  });
  return b;
}

export function placement(b: Squares): string {
  let out = '';
  for (let r = 7; r >= 0; r--) {
    let gap = 0;
    for (let f = 0; f < 8; f++) {
      const m = b[r * 8 + f];
      if (!m) { gap++; continue; }
      if (gap) { out += gap; gap = 0; }
      const ch = ' PNBRQK'[Math.abs(m)];
      out += m > 0 ? ch : ch.toLowerCase();
    }
    out += (gap || '') + (r ? '/' : '');
  }
  return out;
}

function looks(b: Squares, man: number, from: number, to: number): boolean {
  const df = (to & 7) - (from & 7), dr = (to >> 3) - (from >> 3), a = Math.abs(df), c = Math.abs(dr);
  if (!a && !c) return false;
  switch (man) {
    case KNIGHT: return a * c === 2;
    case KING: return a <= 1 && c <= 1;
    case BISHOP: if (a !== c) return false; break;
    case ROOK: if (a && c) return false; break;
    default: if (a !== c && a && c) return false;
  }
  const step = Math.sign(dr) * 8 + Math.sign(df);
  for (let q = from + step; q !== to; q += step) if (b[q]) return false;
  return true;
}

export function attacked(b: Squares, sq: number, by: 1 | -1): boolean {
  const f = sq & 7, below = sq - 8 * by;
  if (below >= 0 && below < 64) { if (f > 0 && b[below - 1] === by * PAWN) return true; if (f < 7 && b[below + 1] === by * PAWN) return true; }
  for (let q = 0; q < 64; q++) { const m = b[q] * by; if (m > PAWN && looks(b, m, q, sq)) return true; }
  return false;
}

export interface Step {

  b: Squares;

  ply: number;
  from: number; to: number;

  man: number; took: number; became: number;
}

export function walkBoard(sans: readonly string[], at: (s: Step) => boolean | void, from?: { board: Squares; white: boolean }): boolean {
  const b = from ? from.board.slice() : startBoard(), first = from && !from.white ? 1 : 0;
  for (let i = 0; i < sans.length; i++) {
    const san = sans[i], me = (i + first) % 2 === 0 ? 1 : -1, c0 = san.charCodeAt(0);
    let src = -1, dst = -1, man = 0, took = 0, became = 0;
    if (c0 === 79 || c0 === 48) {
      const home = me === 1 ? 0 : 56, long = san.startsWith('O-O-O') || san.startsWith('0-0-0');
      src = home + 4; dst = home + (long ? 2 : 6); man = KING;
      if (b[src] !== me * KING) return false;
      b[src] = 0; b[dst] = me * KING; b[home + (long ? 0 : 7)] = 0; b[home + (long ? 3 : 5)] = me * ROOK;
    } else {
      let end = san.length;
      while (end > 0 && '+#!?'.includes(san[end - 1])) end--;
      const eq = san.indexOf('=');
      if (eq > 0) { became = LETTER[san[eq + 1]]; end = eq; }
      dst = (san.charCodeAt(end - 1) - 49) * 8 + san.charCodeAt(end - 2) - 97;
      if (!(dst >= 0 && dst < 64)) return false;
      if (c0 >= 97 && c0 <= 104) {
        man = PAWN;
        if (san[1] === 'x') {
          src = dst - 8 * me - (dst & 7) + (c0 - 97);
          if (!b[dst]) { const past = dst - 8 * me; took = PAWN; if (b[past] !== -me * PAWN) return false; b[past] = 0; }
        } else { src = dst - 8 * me; if (!b[src]) src -= 8 * me; }
        if (b[src] !== me * PAWN) return false;
      } else {
        man = LETTER[san[0]];
        if (!man) return false;

        let file = -1, rank = -1;
        for (let k = 1; k < end - 2; k++) { const c = san.charCodeAt(k); if (c >= 97 && c <= 104) file = c - 97; else if (c >= 49 && c <= 56) rank = c - 49; }
        const can: number[] = [];
        for (let q = 0; q < 64; q++) if (b[q] === me * man && (file < 0 || (q & 7) === file) && (rank < 0 || q >> 3 === rank) && looks(b, man, q, dst)) can.push(q);
        if (!can.length) return false;
        src = can[0];
        if (can.length > 1) {
          const king = b.indexOf(me * KING), was = b[dst];
          for (const q of can) { b[q] = 0; b[dst] = me * man; const open = !attacked(b, king, -me as 1 | -1); b[q] = me * man; b[dst] = was; if (open) { src = q; break; } }
        }
      }
      took ||= Math.abs(b[dst]);
      b[src] = 0; b[dst] = me * (became || man);
    }
    if (at({ b, ply: i + 1, from: src, to: dst, man, took, became })) return true;
  }
  return true;
}
