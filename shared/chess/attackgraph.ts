import { Chess } from 'chess.js';

export type Color = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export interface Piece { type: PieceType; color: Color }

export const VALUE: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

export const FILES = 'abcdefgh';
export const idxOf = (sq: string): number => (parseInt(sq[1], 10) - 1) * 8 + FILES.indexOf(sq[0]);
export const sqName = (i: number): string => `${FILES[i & 7]}${(i >> 3) + 1}`;
export const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

const ORTHO: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG: Array<[number, number]> = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const KNIGHT: Array<[number, number]> = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING: Array<[number, number]> = [...ORTHO, ...DIAG];

export type Cells = Array<Piece | null>;

export interface ParsedFen { cells: Cells; turn: Color; castling: string; ep: string | null }

export function parseFen(fen: string): ParsedFen {
  const [placement, turn = 'w', castling = '-', ep = '-'] = fen.trim().split(/\s+/);
  const cells: Cells = new Array(64).fill(null);
  const rows = placement.split('/');
  for (let r = 0; r < 8; r++) {
    let f = 0;
    for (const ch of rows[r] ?? '') {
      if (/\d/.test(ch)) { f += Number(ch); continue; }
      const lower = ch.toLowerCase() as PieceType;
      cells[(7 - r) * 8 + f] = { type: lower, color: ch === lower ? 'b' : 'w' };
      f++;
    }
  }
  return { cells, turn: turn === 'b' ? 'b' : 'w', castling, ep: ep === '-' ? null : ep };
}

const onBoard = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;
const slides = (t: PieceType, diag: boolean) => t === 'q' || (diag ? t === 'b' : t === 'r');

export interface Attack {
  from: string;
  piece: PieceType;
  color: Color;

  xray?: true;

  via?: string;
}

export function attackersOn(cells: Cells, target: number, color: Color): Attack[] {
  const out: Attack[] = [];
  const tf = target & 7, tr = target >> 3;

  const pr = color === 'w' ? tr - 1 : tr + 1;
  for (const df of [-1, 1]) {
    const f = tf + df;
    if (!onBoard(f, pr)) continue;
    const p = cells[pr * 8 + f];
    if (p && p.color === color && p.type === 'p') out.push({ from: sqName(pr * 8 + f), piece: 'p', color });
  }
  for (const [df, dr] of KNIGHT) {
    const f = tf + df, r = tr + dr;
    if (!onBoard(f, r)) continue;
    const p = cells[r * 8 + f];
    if (p && p.color === color && p.type === 'n') out.push({ from: sqName(r * 8 + f), piece: 'n', color });
  }
  for (const [df, dr] of KING) {
    const f = tf + df, r = tr + dr;
    if (!onBoard(f, r)) continue;
    const p = cells[r * 8 + f];
    if (p && p.color === color && p.type === 'k') out.push({ from: sqName(r * 8 + f), piece: 'k', color });
  }
  for (const diag of [false, true]) {
    for (const [df, dr] of diag ? DIAG : ORTHO) {
      let f = tf + df, r = tr + dr;
      while (onBoard(f, r)) {
        const p = cells[r * 8 + f];
        if (p) {
          if (p.color === color && slides(p.type, diag)) out.push({ from: sqName(r * 8 + f), piece: p.type, color });
          break;
        }
        f += df; r += dr;
      }
    }
  }
  return out;
}

export function xraysOn(cells: Cells, target: number, color: Color): Attack[] {
  const out: Attack[] = [];
  const tf = target & 7, tr = target >> 3;
  for (const diag of [false, true]) {
    for (const [df, dr] of diag ? DIAG : ORTHO) {
      let f = tf + df, r = tr + dr;
      let blocker: number | null = null;
      while (onBoard(f, r)) {
        const i = r * 8 + f;
        const p = cells[i];
        if (p) {
          if (blocker === null) { blocker = i; }
          else {
            if (p.color === color && slides(p.type, diag)) out.push({ from: sqName(i), piece: p.type, color, xray: true, via: sqName(blocker) });
            break;
          }
        }
        f += df; r += dr;
      }
    }
  }
  return out;
}

export function attackedOn(cells: Cells, target: number, color: Color): boolean {
  return attackersOn(cells, target, color).length > 0;
}

export function attacksOf(cells: Cells, from: number): number[] {
  const p = cells[from];
  if (!p) return [];
  const out: number[] = [];
  const ff = from & 7, fr = from >> 3;
  if (p.type === 'p') {
    const r = fr + (p.color === 'w' ? 1 : -1);
    for (const df of [-1, 1]) if (onBoard(ff + df, r)) out.push(r * 8 + ff + df);
    return out;
  }
  if (p.type === 'n' || p.type === 'k') {
    for (const [df, dr] of p.type === 'n' ? KNIGHT : KING) if (onBoard(ff + df, fr + dr)) out.push((fr + dr) * 8 + ff + df);
    return out;
  }
  const dirs = p.type === 'q' ? KING : p.type === 'r' ? ORTHO : DIAG;
  for (const [df, dr] of dirs) {
    let f = ff + df, r = fr + dr;
    while (onBoard(f, r)) {
      out.push(r * 8 + f);
      if (cells[r * 8 + f]) break;
      f += df; r += dr;
    }
  }
  return out;
}

export function kingSquare(cells: Cells, color: Color): number {
  for (let i = 0; i < 64; i++) { const p = cells[i]; if (p && p.type === 'k' && p.color === color) return i; }
  return -1;
}

export interface Pin {
  kind: 'absolute' | 'relative';
  color: Color;
  pinned: string;
  pinner: string;

  target: string;

  line: string[];
}

function pinsOn(cells: Cells): Pin[] {
  const out: Pin[] = [];
  for (let t = 0; t < 64; t++) {
    const tp = cells[t];
    if (!tp || tp.type === 'p') continue;
    const tf = t & 7, tr = t >> 3;
    for (const diag of [false, true]) {
      for (const [df, dr] of diag ? DIAG : ORTHO) {
        let f = tf + df, r = tr + dr;
        let front: number | null = null;
        const between: number[] = [];
        while (onBoard(f, r)) {
          const i = r * 8 + f;
          const p = cells[i];
          if (front !== null) between.push(i);
          if (p) {
            if (front === null) {
              if (p.color !== tp.color || p.type === 'k') break;
              front = i;
            } else {
              if (p.color !== tp.color && slides(p.type, diag)) {
                const fp = cells[front]!;
                const absolute = tp.type === 'k';
                if (absolute || VALUE[tp.type] > VALUE[fp.type]) {
                  out.push({
                    kind: absolute ? 'absolute' : 'relative', color: tp.color,
                    pinned: sqName(front), pinner: sqName(i), target: sqName(t),
                    line: between.map(sqName),
                  });
                }
              }
              break;
            }
          }
          f += df; r += dr;
        }
      }
    }
  }
  return out;
}

export interface RawMove { from: string; to: string; promotion?: string; san: string; flags: string; piece: string; captured?: string }

export function playOn(cells: Cells, mv: RawMove): Cells {
  const next = cells.slice();
  const from = idxOf(mv.from), to = idxOf(mv.to);
  const p = next[from]!;
  next[from] = null;
  if (mv.flags.includes('e')) next[(from & ~7) | (to & 7)] = null;
  next[to] = mv.promotion ? { type: mv.promotion as PieceType, color: p.color } : p;
  if (mv.flags.includes('k') || mv.flags.includes('q')) {
    const rank = from & ~7;
    const [rf, rt] = mv.flags.includes('k') ? [7, 5] : [0, 3];
    next[rank | rt] = next[rank | rf];
    next[rank | rf] = null;
  }
  return next;
}

export function nullMoveFen(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  parts[1] = parts[1] === 'b' ? 'w' : 'b';
  parts[3] = '-';
  return parts.join(' ');
}

export interface CheckMove { san: string; from: string; to: string; mate: boolean; kinds: Array<'direct' | 'discovered' | 'castle' | 'promotion' | 'ep'> }

export function legalMovesOn(pos: ParsedFen): RawMove[] {
  const { cells, turn, castling, ep } = pos;
  const enemy = other(turn);
  const out: RawMove[] = [];
  const push = (from: number, to: number, flags: string, promotion?: string) => {
    const mv: RawMove = { from: sqName(from), to: sqName(to), flags, san: '', piece: cells[from]!.type };
    if (promotion) mv.promotion = promotion;
    const cap = cells[to];
    if (cap) mv.captured = cap.type;
    else if (flags.includes('e')) mv.captured = 'p';
    const after = playOn(cells, mv);
    const k = kingSquare(after, turn);
    if (k >= 0 && attackedOn(after, k, enemy)) return;
    out.push(mv);
  };
  const epIdx = ep ? idxOf(ep) : -1;
  for (let from = 0; from < 64; from++) {
    const p = cells[from];
    if (!p || p.color !== turn) continue;
    const ff = from & 7, fr = from >> 3;
    if (p.type === 'p') {
      const dir = turn === 'w' ? 1 : -1;
      const startRank = turn === 'w' ? 1 : 6;
      const promoRank = turn === 'w' ? 7 : 0;
      const r1 = fr + dir;
      if (r1 < 0 || r1 > 7) continue;
      const pawnTo = (to: number, flags: string) => {
        if ((to >> 3) === promoRank) for (const pr of ['q', 'r', 'b', 'n']) push(from, to, flags + 'p', pr);
        else push(from, to, flags);
      };
      if (!cells[r1 * 8 + ff]) {
        pawnTo(r1 * 8 + ff, 'n');
        const r2 = fr + 2 * dir;
        if (fr === startRank && !cells[r2 * 8 + ff]) push(from, r2 * 8 + ff, 'b');
      }
      for (const df of [-1, 1]) {
        const f = ff + df;
        if (f < 0 || f > 7) continue;
        const to = r1 * 8 + f;
        const t = cells[to];
        if (t && t.color === enemy) pawnTo(to, 'c');
        else if (to === epIdx) push(from, to, 'e');
      }
      continue;
    }
    for (const to of attacksOf(cells, from)) {
      const t = cells[to];
      if (t && t.color === turn) continue;
      push(from, to, t ? 'c' : 'n');
    }
    if (p.type === 'k') {
      const home = turn === 'w' ? 0 : 56;
      if (from !== home + 4 || attackedOn(cells, from, enemy)) continue;
      const [kRight, qRight] = turn === 'w' ? ['K', 'Q'] : ['k', 'q'];
      const rookAt = (i: number) => { const r = cells[i]; return !!r && r.type === 'r' && r.color === turn; };
      if (castling.includes(kRight) && rookAt(home + 7) && !cells[home + 5] && !cells[home + 6]
        && !attackedOn(cells, home + 5, enemy)) push(from, home + 6, 'k');
      if (castling.includes(qRight) && rookAt(home) && !cells[home + 1] && !cells[home + 2] && !cells[home + 3]
        && !attackedOn(cells, home + 3, enemy)) push(from, home + 2, 'q');
    }
  }
  return out;
}

function withTurn(pos: ParsedFen, cells: Cells): ParsedFen {
  return { cells, turn: other(pos.turn), castling: pos.castling, ep: null };
}

export function checksFor(fen: string): CheckMove[] {
  const pos = parseFen(fen);
  const { cells, turn } = pos;
  const enemyKing = kingSquare(cells, other(turn));
  if (enemyKing < 0) return [];
  const out: CheckMove[] = [];
  let chess: Chess | null = null;
  for (const mv of legalMovesOn(pos)) {
    const after = playOn(cells, mv);
    const atk = attackersOn(after, enemyKing, turn);
    if (!atk.length) continue;
    const kinds: CheckMove['kinds'] = [];
    if (atk.some((a) => a.from === mv.to)) kinds.push('direct');
    if (atk.some((a) => a.from !== mv.to)) kinds.push('discovered');
    if (mv.flags.includes('k') || mv.flags.includes('q')) kinds.push('castle');
    if (mv.promotion) kinds.push('promotion');
    if (mv.flags.includes('e')) kinds.push('ep');

    const mate = legalMovesOn(withTurn(pos, after)).length === 0;
    let san = '';
    try {
      chess ??= new Chess(fen);
      san = chess.move({ from: mv.from, to: mv.to, promotion: mv.promotion }).san.replace(/[+#]$/, '');
      chess.undo();
    } catch { continue; }
    out.push({ san: san + (mate ? '#' : '+'), from: mv.from, to: mv.to, mate, kinds });
  }
  return out;
}

export interface SquareInfo {
  square: string;
  piece: Piece | null;
  attackers: Record<Color, Attack[]>;
  xrays: Record<Color, Attack[]>;
}

export interface AttackGraph {
  fen: string;
  turn: Color;
  inCheck: boolean;
  cells: Cells;
  squares: Record<string, SquareInfo>;
  pins: Pin[];

  checks: CheckMove[];

  mateIn1: Record<Color, string[] | null>;
  attackers(square: string, color: Color): Attack[];

  defenders(square: string): Attack[];
  attacks(from: string): string[];
  pinOf(square: string): Pin | undefined;
}

export function build(fen: string): AttackGraph {
  const { cells, turn } = parseFen(fen);
  const squares: Record<string, SquareInfo> = {};
  for (let i = 0; i < 64; i++) {
    const name = sqName(i);
    squares[name] = {
      square: name, piece: cells[i],
      attackers: { w: attackersOn(cells, i, 'w'), b: attackersOn(cells, i, 'b') },
      xrays: { w: xraysOn(cells, i, 'w'), b: xraysOn(cells, i, 'b') },
    };
  }
  const ks = kingSquare(cells, turn);
  const inCheck = ks >= 0 && attackedOn(cells, ks, other(turn));
  const pins = pinsOn(cells);

  let checks: CheckMove[] | null = null;
  let mates: Record<Color, string[] | null> | null = null;
  const graph: AttackGraph = {
    fen, turn, inCheck, cells, squares, pins,
    get checks() { return (checks ??= checksFor(fen)); },
    get mateIn1() {
      if (!mates) {
        mates = { w: null, b: null };
        mates[turn] = graph.checks.filter((c) => c.mate).map((c) => c.san);
        mates[other(turn)] = inCheck ? null : checksFor(nullMoveFen(fen)).filter((c) => c.mate).map((c) => c.san);
      }
      return mates;
    },
    attackers: (square, color) => squares[square]?.attackers[color] ?? [],
    defenders: (square) => {
      const s = squares[square];
      return s?.piece ? s.attackers[s.piece.color] : [];
    },
    attacks: (from) => attacksOf(cells, idxOf(from)).map(sqName),
    pinOf: (square) => pins.find((p) => p.pinned === square),
  };
  return graph;
}

export function mateThreats(fen: string, color: Color): string[] | null {
  return build(fen).mateIn1[color];
}
