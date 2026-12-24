import { Chess } from 'chess.js';
import {
  parseFen, attackersOn, attacksOf, kingSquare, idxOf, sqName, other, playOn, legalMovesOn,
  type Cells, type Color, type PieceType, type RawMove,
} from './attackgraph';
import { seeMove, bestCaptureOn } from './see';
import config from './detectors.config.json';

export type { Color };

export const THEMES = [
  'mate', 'mateIn1', 'mateIn2', 'mateIn3', 'mateIn4', 'mateIn5', 'backRankMate', 'smotheredMate',
  'fork', 'pin', 'skewer', 'discoveredAttack', 'doubleCheck', 'hangingPiece',
  'deflection', 'attraction', 'capturingDefender', 'interference', 'clearance', 'trappedPiece',
  'xRayAttack', 'intermezzo', 'quietMove', 'sacrifice', 'exposedKing', 'advancedPawn',
  'promotion', 'underPromotion',
] as const;
export type Theme = (typeof THEMES)[number];

export interface Detection {
  theme: Theme;

  squares: string[];

  ply: number;
}

export interface DetectOptions {

  maxPlies?: number;

  engineMate?: number | null;
}

export type Detector = (fen: string, line: readonly string[], beneficiary: Color, opts?: DetectOptions) => Detection | null;

export const PARAMS = {

  payoffMin: 2,

  forkPayoff: 'capture' as 'capture' | 'material',

  forkKing: false,

  hangingRule: 'free' as 'free' | 'see',

  hangingMaxBenMoves: 2,

  sacrificeDip: 2,

  advancedRank: 7,

  advancedIncludesPromotion: false,

  exposedShieldMax: 1,

  exposedChecks: 2,

  discoveredCheckCounts: true,

  backRankRule: 'covered' as 'own' | 'covered',

  pinPreventsDefence: true,

  intermezzoMidLine: false,
};

const V: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const MAT: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const ORTHO: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG: Array<[number, number]> = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ALL_DIRS = [...ORTHO, ...DIAG];

const onBoard = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;
const isSlider = (t: PieceType) => t === 'b' || t === 'r' || t === 'q';
const slidesDir = (t: PieceType, df: number, dr: number) => {
  const diag = df !== 0 && dr !== 0;
  return t === 'q' || (diag ? t === 'b' : t === 'r');
};
const dirsOf = (t: PieceType) => (t === 'q' ? ALL_DIRS : t === 'r' ? ORTHO : t === 'b' ? DIAG : []);

const relRank = (sq: number, color: Color) => (color === 'w' ? (sq >> 3) + 1 : 8 - (sq >> 3));

function dirBetween(a: number, b: number): [number, number] | null {
  const df = (b & 7) - (a & 7), dr = (b >> 3) - (a >> 3);
  if (df === 0 && dr === 0) return null;
  if (df !== 0 && dr !== 0 && Math.abs(df) !== Math.abs(dr)) return null;
  return [Math.sign(df), Math.sign(dr)];
}

function between(a: number, b: number, x: number): boolean {
  const d = dirBetween(a, b);
  if (!d) return false;
  let f = (a & 7) + d[0], r = (a >> 3) + d[1];
  while (onBoard(f, r)) {
    const i = r * 8 + f;
    if (i === b) return false;
    if (i === x) return true;
    f += d[0]; r += d[1];
  }
  return false;
}

function advantage(cells: Cells, us: Color): number {
  let adv = 0;
  for (const p of cells) if (p && p.type !== 'k') adv += (p.color === us ? 1 : -1) * MAT[p.type];
  return adv;
}

function attackSet(cells: Cells, from: number): Set<number> {
  return new Set(attacksOf(cells, from));
}

interface Ply {
  i: number;
  mover: Color;
  ben: boolean;
  from: number;
  to: number;
  piece: PieceType;
  placed: PieceType;
  captured: PieceType | null;
  promotion: PieceType | null;
  castle: boolean;
  before: Cells;
  after: Cells;
  fenAfter: string;
  check: boolean;
  mate: boolean;

  adv: number;
}

interface Ctx {
  ben: Color;
  opp: Color;
  start: Cells;
  plies: Ply[];

  benIdx: number[];

  firstBen: number;

  base: number;

  benMates: boolean;

  mateMoves: number;

  endAdv: number;

  maxAdv: number;
}

function buildCtx(fen: string, line: readonly string[], ben: Color): Ctx | null {
  let chess: Chess;
  try { chess = new Chess(fen); } catch { return null; }
  const opp = other(ben);
  let cells = parseFen(fen).cells;
  const start = cells;
  const plies: Ply[] = [];
  for (let i = 0; i < line.length; i++) {
    const u = line[i];
    if (!u || u.length < 4) break;
    let mv;
    try { mv = chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.length > 4 ? u[4] : undefined }); } catch { break; }
    const raw: RawMove = { from: mv.from, to: mv.to, flags: mv.flags, san: mv.san, piece: mv.piece };
    if (mv.promotion) raw.promotion = mv.promotion;
    const before = cells;
    const after = playOn(before, raw);
    cells = after;
    const check = chess.inCheck();
    const mate = check && chess.isCheckmate();
    plies.push({
      i, mover: mv.color as Color, ben: mv.color === ben,
      from: idxOf(mv.from), to: idxOf(mv.to), piece: mv.piece as PieceType,
      placed: (mv.promotion ?? mv.piece) as PieceType,
      captured: (mv.captured ?? null) as PieceType | null,
      promotion: (mv.promotion ?? null) as PieceType | null,
      castle: mv.flags.includes('k') || mv.flags.includes('q'),
      before, after, fenAfter: mv.after, check, mate,
      adv: advantage(after, ben),
    });
    if (mate) break;
  }
  const benIdx: number[] = [];
  plies.forEach((p, k) => { if (p.ben) benIdx.push(k); });
  const firstBen = benIdx.length ? benIdx[0] : -1;
  const base = firstBen >= 0 ? advantage(plies[firstBen].before, ben) : advantage(start, ben);
  const last = plies[plies.length - 1];
  const benMates = !!last && last.mate && last.ben;
  let endAdv = last ? last.adv : base;
  if (last && !last.mate) {

    const best = bestCaptureOn(last.after, last.to);
    if (best && best.see > 0) endAdv += last.ben ? -best.see : best.see;
  }
  let maxAdv = endAdv;
  for (let k = Math.max(firstBen, 0); k < plies.length; k++) if (!plies[k].ben) maxAdv = Math.max(maxAdv, plies[k].adv);
  return { ben, opp, start, plies, benIdx, firstBen, base, benMates, mateMoves: benMates ? benIdx.length : 0, endAdv, maxAdv };
}

const CACHE_MAX = 8;
const cache = new Map<string, Ctx | null>();
function ctxOf(fen: string, line: readonly string[], ben: Color): Ctx | null {
  const key = `${fen}|${line.join(' ')}|${ben}`;
  if (cache.has(key)) return cache.get(key)!;
  const c = buildCtx(fen, line, ben);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, c);
  return c;
}

function windowed(ctx: Ctx, opts?: DetectOptions): Ply[] {
  const max = opts?.maxPlies ?? 8;
  if (ctx.firstBen < 0) return [];
  return ctx.benIdx.filter((k) => k - ctx.firstBen < max).map((k) => ctx.plies[k]);
}

function pays(ctx: Ctx, k: number, opts?: DetectOptions, min = PARAMS.payoffMin): boolean {
  if (ctx.benMates || (opts?.engineMate ?? 0) > 0) return true;
  const before = advantage(ctx.plies[k].before, ctx.ben);
  return ctx.maxAdv - before >= min;
}

const det = (theme: Theme, squares: number[], ply: number): Detection => ({ theme, squares: squares.map(sqName), ply });

function laterCaptureOn(ctx: Ctx, fromK: number, sq: number): number {
  for (let j = fromK; j < ctx.plies.length; j++) {
    const p = ctx.plies[j];
    if (p.ben && p.captured && p.to === sq) return j;
  }
  return -1;
}

function mateIn(n: number): Detector {
  const theme = `mateIn${n}` as Theme;
  return (fen, line, ben, opts) => {
    const ctx = ctxOf(fen, line, ben);
    if (!ctx) return null;
    if (ctx.benMates && ctx.mateMoves === n) {
      const last = ctx.plies[ctx.plies.length - 1];
      return det(theme, [last.to, kingSquare(last.after, ctx.opp)], last.i);
    }
    if (!ctx.benMates && opts?.engineMate === n && n <= 5) return { theme, squares: [], ply: ctx.firstBen >= 0 ? ctx.plies[ctx.firstBen].i : 0 };
    return null;
  };
}

const mate: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  if (ctx.benMates) {
    const last = ctx.plies[ctx.plies.length - 1];
    return det('mate', [last.to, kingSquare(last.after, ctx.opp)], last.i);
  }
  if ((opts?.engineMate ?? 0) > 0) return { theme: 'mate', squares: [], ply: ctx.firstBen >= 0 ? ctx.plies[ctx.firstBen].i : 0 };
  return null;
};

const backRankMate: Detector = (fen, line, ben) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx || !ctx.benMates) return null;
  const last = ctx.plies[ctx.plies.length - 1];
  const cells = last.after;
  const k = kingSquare(cells, ctx.opp);
  if (k < 0 || relRank(k, ctx.opp) !== 1) return null;
  const checkers = attackersOn(cells, k, ben).map((a) => idxOf(a.from));
  if (!checkers.length || !checkers.every((c) => (c >> 3) === (k >> 3))) return null;
  const fwd = (k >> 3) + (ctx.opp === 'w' ? 1 : -1);
  let own = 0;
  for (const df of [-1, 0, 1]) {
    const f = (k & 7) + df;
    if (!onBoard(f, fwd)) continue;
    const s = fwd * 8 + f;
    const p = cells[s];
    if (p && p.color === ctx.opp) { own++; continue; }
    if (PARAMS.backRankRule === 'own') return null;
    if (!attackersOn(cells, s, ben).length) return null;
  }
  if (own === 0) return null;
  return det('backRankMate', [k, ...checkers], last.i);
};

const smotheredMate: Detector = (fen, line, ben) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx || !ctx.benMates) return null;
  const last = ctx.plies[ctx.plies.length - 1];
  const cells = last.after;
  const k = kingSquare(cells, ctx.opp);
  if (k < 0) return null;
  const checkers = attackersOn(cells, k, ben);
  if (checkers.length !== 1 || checkers[0].piece !== 'n') return null;
  for (const [df, dr] of ALL_DIRS) {
    const f = (k & 7) + df, r = (k >> 3) + dr;
    if (!onBoard(f, r)) continue;
    const p = cells[r * 8 + f];
    if (!p || p.color !== ctx.opp) return null;
  }
  return det('smotheredMate', [k, idxOf(checkers[0].from)], last.i);
};

const fork: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, opts)) {
    if (p.placed === 'k' && !PARAMS.forkKing) continue;
    const cells = p.after;
    const targets: number[] = [];
    for (const t of attacksOf(cells, p.to)) {
      const x = cells[t];
      if (!x || x.color === ben || x.type === 'p') continue;
      if (x.type === 'k' || V[x.type] > V[p.placed] || seeMove(cells, p.to, t) > 0) targets.push(t);
    }
    if (targets.length < 2) continue;
    const k = ctx.plies.indexOf(p);
    if (PARAMS.forkPayoff === 'capture') {
      const hit = targets.some((t) => laterCaptureOn(ctx, k + 1, t) >= 0);
      if (!hit) continue;
    } else if (!pays(ctx, k, opts)) continue;
    return det('fork', [p.to, ...targets], p.i);
  }
  return null;
};

interface PinInfo { pinner: number; pinned: number; behind: number; absolute: boolean }

function pinsAgainst(cells: Cells, pinnerColor: Color): PinInfo[] {
  const out: PinInfo[] = [];
  for (let s = 0; s < 64; s++) {
    const p = cells[s];
    if (!p || p.color !== pinnerColor || !isSlider(p.type)) continue;
    for (const [df, dr] of dirsOf(p.type)) {
      let f = (s & 7) + df, r = (s >> 3) + dr;
      let first = -1;
      while (onBoard(f, r)) {
        const i = r * 8 + f;
        const q = cells[i];
        if (q) {
          if (q.color === pinnerColor) break;
          if (first < 0) {
            if (q.type === 'k') break;
            first = i;
          } else {
            const fp = cells[first]!;
            if (q.type === 'k') out.push({ pinner: s, pinned: first, behind: i, absolute: true });
            else if (q.type !== 'p' && V[q.type] > V[fp.type]) out.push({ pinner: s, pinned: first, behind: i, absolute: false });
            break;
          }
        }
        f += df; r += dr;
      }
    }
  }
  return out;
}

const pin: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, opts)) {
    const k = ctx.plies.indexOf(p);

    if (p.captured) {
      const pinned = pinsAgainst(p.before, ben).find((x) => x.pinned === p.to);
      if (pinned && seeMove(p.before, p.from, p.to) > 0) return det('pin', [pinned.pinned, pinned.pinner, pinned.behind], p.i);
    }

    if (PARAMS.pinPreventsDefence) {
      const pins = pinsAgainst(p.after, ben).filter((x) => x.absolute);
      if (pins.length) {
        const atk = attackersOn(p.after, p.to, ctx.opp).map((a) => idxOf(a.from));
        const pinnedHere = pins.filter((x) => atk.includes(x.pinned) && !between(x.pinner, x.behind, p.to) && x.pinner !== p.to);
        if (pinnedHere.length) {

          const free = p.after.slice();
          for (const x of pinnedHere) free[x.pinned] = null;
          const safe = !bestCaptureOn(free, p.to) || bestCaptureOn(free, p.to)!.see <= 0;
          const naive = bestCaptureOn(p.after, p.to);
          if (safe && naive && naive.see > 0 && pays(ctx, k, opts)) {
            return det('pin', [pinnedHere[0].pinned, pinnedHere[0].pinner, pinnedHere[0].behind, p.to], p.i);
          }
        }
      }
    }
  }
  return null;
};

const skewer: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, opts)) {
    if (!isSlider(p.placed)) continue;
    const cells = p.after;
    for (const [df, dr] of dirsOf(p.placed)) {
      let f = (p.to & 7) + df, r = (p.to >> 3) + dr;
      let front = -1, back = -1;
      while (onBoard(f, r)) {
        const i = r * 8 + f;
        if (cells[i]) {
          if (front < 0) front = i;
          else { back = i; break; }
        }
        f += df; r += dr;
      }
      if (front < 0 || back < 0) continue;
      const X = cells[front]!, Y = cells[back]!;
      if (X.color === ben || Y.color === ben || X.type === 'p') continue;
      if (!(X.type === 'k' || V[X.type] > V[Y.type])) continue;
      const k = ctx.plies.indexOf(p);
      const j = laterCaptureOn(ctx, k + 1, back);
      if (j < 0 || ctx.plies[j].from !== p.to) continue;
      return det('skewer', [p.to, front, back], p.i);
    }
  }
  return null;
};

const discoveredAttack: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, opts)) {
    if (p.castle) continue;
    const k = ctx.plies.indexOf(p);
    for (let s = 0; s < 64; s++) {
      const S = p.after[s];
      if (!S || S.color !== ben || s === p.to || !isSlider(S.type)) continue;
      const d = dirBetween(s, p.from);
      if (!d || !slidesDir(S.type, d[0], d[1])) continue;

      let f = (p.from & 7) + d[0], r = (p.from >> 3) + d[1];
      let target = -1;

      if (!attackSet(p.after, s).has(p.from)) continue;
      while (onBoard(f, r)) {
        const i = r * 8 + f;
        if (p.after[i]) { target = i; break; }
        f += d[0]; r += d[1];
      }
      if (target < 0 || target === p.to) continue;
      const X = p.after[target]!;
      if (X.color === ben || X.type === 'p') continue;
      if (X.type === 'k') {
        if (!PARAMS.discoveredCheckCounts) continue;
        if (!pays(ctx, k, opts)) continue;
        return det('discoveredAttack', [s, target, p.from], p.i);
      }

      const won = laterCaptureOn(ctx, k + 1, target) >= 0;
      if (!(won || (V[X.type] > V[S.type] && pays(ctx, k, opts)))) continue;
      return det('discoveredAttack', [s, target, p.from], p.i);
    }
  }
  return null;
};

const doubleCheck: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, { ...opts, maxPlies: Infinity })) {
    if (!p.check) continue;
    const k = kingSquare(p.after, ctx.opp);
    const atk = attackersOn(p.after, k, ben);
    if (atk.length >= 2) return det('doubleCheck', [k, ...atk.map((a) => idxOf(a.from))], p.i);
  }
  return null;
};

const hangingPiece: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx || ctx.firstBen < 0) return null;
  const p = ctx.plies[ctx.firstBen];
  if (!p.captured || p.captured === 'p') return null;
  const gain = seeMove(p.before, p.from, p.to);
  if (PARAMS.hangingRule === 'free' ? gain < MAT[p.captured] : gain <= 0) return null;
  if (ctx.benIdx.length > PARAMS.hangingMaxBenMoves && !(opts?.engineMate)) {

    const k2 = ctx.benIdx[1];
    const k3 = k2 + 1 < ctx.plies.length ? k2 + 1 : k2;
    if (ctx.plies[k3].adv < p.adv) return null;
  }
  return det('hangingPiece', [p.to, p.from], p.i);
};

const deflection: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, opts)) {
    const k = ctx.plies.indexOf(p);
    const r = ctx.plies[k + 1], n = ctx.plies[k + 2];
    if (!r || !n) continue;
    if (!(p.captured || p.check)) continue;
    const tookBait = !!r.captured && r.to === p.to;
    if (!tookBait && !(p.check && r.piece === 'k')) continue;
    const S = n.to;
    if (S === r.to) continue;
    if (!attackSet(p.after, r.from).has(S) || attackSet(r.after, r.to).has(S)) continue;
    if (!(n.captured || n.check || n.promotion)) continue;
    if (!pays(ctx, k, opts)) continue;
    return det('deflection', [r.from, S, p.to], p.i);
  }
  return null;
};

const attraction: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, opts)) {
    const k = ctx.plies.indexOf(p);
    const r = ctx.plies[k + 1], n = ctx.plies[k + 2];
    if (!r || !n) continue;
    if (!r.captured || r.to !== p.to || r.piece === 'p') continue;
    const T = p.to;
    const A = r.piece;
    let hit = false;
    if (A === 'k') hit = n.check;
    else hit = attackSet(n.after, n.to).has(T) && (n.check || attacksOf(n.after, n.to).filter((t) => {
      const x = n.after[t];
      return x && x.color === ctx.opp && x.type !== 'p';
    }).length >= 2);
    if (!hit && laterCaptureOn(ctx, k + 2, T) >= 0 && A !== 'k') hit = true;
    if (!hit) continue;
    if (!pays(ctx, k, opts)) continue;
    return det('attraction', [T, r.from], p.i);
  }
  return null;
};

const capturingDefender: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, opts)) {
    if (!p.captured || p.captured === 'k') continue;
    const k = ctx.plies.indexOf(p);
    const guarded = attacksOf(p.before, p.to).filter((x) => {
      const X = p.before[x];
      return X && X.color === ctx.opp && X.type !== 'k' && x !== p.from;
    });
    for (const x of guarded) {
      const j = laterCaptureOn(ctx, k + 1, x);
      if (j < 0 || j > k + 4) continue;

      const before = bestCaptureOn(p.before, x);
      if (before && before.see > 0) continue;
      if (!pays(ctx, k, opts, 1)) continue;
      return det('capturingDefender', [p.to, x], p.i);
    }
  }
  return null;
};

const interference: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, opts)) {
    const k = ctx.plies.indexOf(p);
    const T = p.to;
    const n = ctx.plies[k + 2];
    for (let a = 0; a < 64; a++) {
      const A = p.before[a];
      if (!A || A.color !== ctx.opp || !isSlider(A.type)) continue;
      const d = dirBetween(a, T);
      if (!d || !slidesDir(A.type, d[0], d[1])) continue;
      const beforeSet = attackSet(p.before, a);
      if (!beforeSet.has(T)) continue;
      const afterSet = attackSet(p.after, a);

      const cut: number[] = [];
      let f = (T & 7) + d[0], r = (T >> 3) + d[1];
      while (onBoard(f, r)) {
        const i = r * 8 + f;
        if (!beforeSet.has(i)) break;
        if (!afterSet.has(i)) cut.push(i);
        if (p.before[i]) break;
        f += d[0]; r += d[1];
      }
      if (!cut.length) continue;
      const used = (n && cut.includes(n.to) && (n.captured || n.check || n.promotion))
        || cut.some((c) => { const X = p.before[c]; return X && X.color === ctx.opp && laterCaptureOn(ctx, k + 1, c) >= 0; });
      if (!used || !pays(ctx, k, opts)) continue;
      return det('interference', [T, a, ...cut.slice(0, 1)], p.i);
    }
  }
  return null;
};

const clearance: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  const win = windowed(ctx, opts);
  for (const p of win) {
    const k = ctx.plies.indexOf(p);
    const n = ctx.plies[k + 2];
    if (!n || !n.ben || n.from === p.to) continue;
    if (p.castle) continue;
    const F = p.from;
    const usesSquare = n.to === F || (isSlider(n.piece) && between(n.from, n.to, F));
    if (!usesSquare) continue;
    if (!(n.captured || n.check || n.promotion)) continue;
    if (!(p.check || p.captured) && !threatens(p)) continue;
    if (!pays(ctx, k, opts)) continue;
    return det('clearance', [F, n.from, n.to], p.i);
  }
  return null;
};

function threatens(p: Ply): boolean {
  for (const t of attacksOf(p.after, p.to)) {
    const x = p.after[t];
    if (!x || x.color === p.mover) continue;
    if (x.type === 'k') return true;
    if (seeMove(p.after, p.to, t) > 0) return true;
  }
  return false;
}

const trappedPiece: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, opts)) {
    const k = ctx.plies.indexOf(p);
    const cells = p.after;
    let moves: RawMove[] | null = null;
    for (let x = 0; x < 64; x++) {
      const X = cells[x];
      if (!X || X.color !== ctx.opp || X.type === 'p' || X.type === 'k') continue;
      const cap = bestCaptureOn(cells, x);
      if (!cap || cap.see <= 0) continue;

      let sq = x, takenAt = -1;
      for (let j = k + 1; j < ctx.plies.length; j++) {
        const q = ctx.plies[j];
        if (!q.ben && q.from === sq) sq = q.to;
        else if (q.ben && q.captured && q.to === sq) { takenAt = j; break; }
      }
      if (takenAt < 0) continue;
      if (!moves) {
        try { moves = legalMovesOn(parseFen(p.fenAfter)); } catch { moves = []; }
      }
      const own = moves.filter((m) => m.from === sqName(x));
      const escapes = own.some((m) => {
        const to = idxOf(m.to);
        const gain = m.captured ? MAT[m.captured as PieceType] : 0;
        if (gain >= MAT[X.type]) return true;
        const nextCells = playOn(cells, m);
        const c = bestCaptureOn(nextCells, to);
        return !c || c.see - gain <= 0;
      });
      if (escapes) continue;
      return det('trappedPiece', [x], p.i);
    }
  }
  return null;
};

const xRayAttack: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, opts)) {
    const k = ctx.plies.indexOf(p);
    if (k < 1) continue;
    const r = ctx.plies[k - 1];
    if (r.ben || !r.captured || p.to !== r.to || !p.captured) continue;
    if (!isSlider(p.piece) || !between(p.from, p.to, r.from)) continue;
    const d = dirBetween(p.from, p.to)!;
    if (!slidesDir(p.piece, d[0], d[1])) continue;
    if (!pays(ctx, k, opts, 1) && !ctx.benMates) continue;
    return det('xRayAttack', [p.from, r.from, p.to], p.i);
  }
  return null;
};

const intermezzo: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, opts)) {
    const k = ctx.plies.indexOf(p);
    if (k < 1) continue;
    if (!PARAMS.intermezzoMidLine && k !== ctx.firstBen) continue;
    const r = ctx.plies[k - 1];
    if (r.ben || !r.captured) continue;
    const R = r.to;
    if (p.to === R) continue;
    if (!attackersOn(r.after, R, ben).length) continue;
    if (!(p.check || p.captured || threatens(p))) continue;

    let sq = R, taken = -1;
    for (let j = k + 1; j < ctx.plies.length; j++) {
      const q = ctx.plies[j];
      if (!q.ben && q.from === sq) sq = q.to;
      else if (q.ben && q.captured && q.to === sq) { taken = j; break; }
    }
    if (taken < 0) continue;
    return det('intermezzo', [p.to, R], p.i);
  }
  return null;
};

const quietMove: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  const win = windowed(ctx, opts);
  const lastBen = ctx.benIdx[ctx.benIdx.length - 1];
  for (const p of win) {
    const k = ctx.plies.indexOf(p);
    if (k === lastBen) continue;
    if (p.captured || p.check || p.promotion || p.castle) continue;
    if (threatens(p)) continue;

    const hangBefore = enemyEnPrise(p.before, ben), hangAfter = enemyEnPrise(p.after, ben);
    if (hangAfter > hangBefore) continue;
    if (!pays(ctx, k, opts)) continue;
    return det('quietMove', [p.from, p.to], p.i);
  }
  return null;
};

function enemyEnPrise(cells: Cells, ben: Color): number {
  let n = 0;
  for (let i = 0; i < 64; i++) {
    const x = cells[i];
    if (!x || x.color === ben || x.type === 'k') continue;
    const c = bestCaptureOn(cells, i);
    if (c && c.see > 0) n++;
  }
  return n;
}

const sacrifice: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx || ctx.firstBen < 0) return null;
  for (const p of windowed(ctx, { ...opts, maxPlies: Infinity })) {
    const k = ctx.plies.indexOf(p);
    const r = ctx.plies[k + 1];
    if (!r || !r.captured || p.promotion) continue;

    if (r.to !== p.to && !attackSet(p.after, r.from).has(r.to)) continue;
    if (r.adv > ctx.base - PARAMS.sacrificeDip) continue;
    const recovered = ctx.benMates || (opts?.engineMate ?? 0) > 0 || ctx.endAdv >= ctx.base;
    if (!recovered) continue;
    return det('sacrifice', [p.to], p.i);
  }
  return null;
};

const exposedKing: Detector = (fen, line, ben) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx || ctx.firstBen < 0) return null;
  const cells = ctx.plies[ctx.firstBen].before;
  const k = kingSquare(cells, ctx.opp);
  if (k < 0) return null;
  const up = ctx.opp === 'w' ? 1 : -1;
  let shield = 0;
  for (const dr of [1, 2]) for (const df of [-1, 0, 1]) {
    const f = (k & 7) + df, r = (k >> 3) + up * dr;
    if (!onBoard(f, r)) continue;
    const q = cells[r * 8 + f];
    if (q && q.color === ctx.opp && q.type === 'p') shield++;
  }
  if (shield > PARAMS.exposedShieldMax) return null;
  if (relRank(k, ctx.opp) === 1 && shield > 0) return null;
  const checks = ctx.benIdx.filter((j) => ctx.plies[j].check).length;
  if (checks < PARAMS.exposedChecks) return null;
  if (!ctx.benMates && ctx.endAdv - ctx.base < PARAMS.payoffMin) return null;
  return det('exposedKing', [k], ctx.plies[ctx.firstBen].i);
};

const advancedPawn: Detector = (fen, line, ben, opts) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const p of windowed(ctx, opts)) {
    if (p.piece !== 'p') continue;
    if (p.promotion && !PARAMS.advancedIncludesPromotion) continue;
    if (relRank(p.to, ben) < PARAMS.advancedRank) continue;
    return det('advancedPawn', [p.to], p.i);
  }
  return null;
};

const promotion: Detector = (fen, line, ben) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const k of ctx.benIdx) {
    const p = ctx.plies[k];
    if (p.promotion) return det('promotion', [p.to], p.i);
  }
  return null;
};

const underPromotion: Detector = (fen, line, ben) => {
  const ctx = ctxOf(fen, line, ben);
  if (!ctx) return null;
  for (const k of ctx.benIdx) {
    const p = ctx.plies[k];
    if (p.promotion && p.promotion !== 'q') return det('underPromotion', [p.to], p.i);
  }
  return null;
};

export const DETECTORS: Record<Theme, Detector> = {
  mate, mateIn1: mateIn(1), mateIn2: mateIn(2), mateIn3: mateIn(3), mateIn4: mateIn(4), mateIn5: mateIn(5),
  backRankMate, smotheredMate,
  fork, pin, skewer, discoveredAttack, doubleCheck, hangingPiece,
  deflection, attraction, capturingDefender, interference, clearance, trappedPiece,
  xRayAttack, intermezzo, quietMove, sacrifice, exposedKing, advancedPawn,
  promotion, underPromotion,
};

export interface DetectorConfig {
  version: number;
  minPrecisionLcb: number;
  enabled: Partial<Record<Theme, boolean>>;
  [k: string]: unknown;
}

export function enabledThemes(cfg: DetectorConfig = config as DetectorConfig): Theme[] {
  return THEMES.filter((t) => cfg.enabled?.[t] === true);
}

export function detect(fen: string, line: readonly string[], beneficiary: Color, opts: DetectOptions & { themes?: readonly Theme[] } = {}): Detection[] {
  const out: Detection[] = [];
  for (const t of opts.themes ?? THEMES) {
    const d = DETECTORS[t](fen, line, beneficiary, opts);
    if (d) out.push(d);
  }
  return out;
}

export function classifyTactic(fen: string, line: readonly string[], beneficiary: Color, opts: DetectOptions & { themes?: readonly Theme[] } = {}): Theme[] {
  return detect(fen, line, beneficiary, { ...opts, themes: opts.themes ?? enabledThemes() }).map((d) => d.theme);
}

export function sideToMove(fen: string): Color {
  return fen.trim().split(/\s+/)[1] === 'b' ? 'b' : 'w';
}

export function clearDetectorCache(): void { cache.clear(); }
