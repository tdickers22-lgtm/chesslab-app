import { attacked, BISHOP, KING, KNIGHT, PAWN, QUEEN, ROOK, walkBoard, type Squares } from './chess/boardWalk';

export type Side = 'white' | 'black';
export type Range = readonly [number, number];

export interface AheadRule { more?: Partial<Record<'p' | 'm' | 'r' | 'q', Range>>; each?: Partial<Record<'p' | 'm' | 'r' | 'q' | 'pieces', Range>>; worth?: Range }
export const STANDS = 6, FIRST = 20, WINDOW = 60;

const EVEN: Range = [0, 0];
export const AHEAD = {

  queens: { more: { q: EVEN }, each: { q: [1, 1] }, worth: [2, 8] },
  piece: { more: { m: [1, 1], r: EVEN, q: EVEN, p: [-1, 8] } },
  exchange: { more: { r: [1, 1], m: [-1, -1], q: EVEN, p: [0, 8] } },

  pawn: { more: { m: EVEN, r: EVEN, q: EVEN, p: [1, 1] }, each: { pieces: [2, 5] } },

  rooks: { more: { p: [1, 1] }, each: { r: [1, 1], m: EVEN, q: EVEN } },
} as const satisfies Record<string, AheadRule>;
export type AheadId = keyof typeof AHEAD;

interface Look {  w: number[]; b: number[];  kw: number; kb: number; pw: number; pb: number;  check: boolean;  bishops: '' | 'same' | 'opposite' }
const within = (n: number, r: Range | undefined) => !r || (n >= r[0] && n <= r[1]);
const worth = (m: readonly number[]) => m[1] + 3 * (m[2] + m[3]) + 5 * m[4] + 9 * m[5];
export function fits(rule: AheadRule, me: readonly number[], him: readonly number[]): boolean {
  const { more = {}, each = {} } = rule;
  if (!within(me[1] - him[1], more.p) || !within(me[2] + me[3] - him[2] - him[3], more.m) || !within(me[4] - him[4], more.r) || !within(me[5] - him[5], more.q)) return false;
  if (!within(worth(me) - worth(him), rule.worth)) return false;
  return [me, him].every((x) => within(x[1], each.p) && within(x[2] + x[3], each.m) && within(x[4], each.r) && within(x[5], each.q) && within(x[2] + x[3] + x[4] + x[5], each.pieces));
}
export function menOf(b: Squares): Pick<Look, 'w' | 'b'> {
  const w = [0, 0, 0, 0, 0, 0, 0], k = [0, 0, 0, 0, 0, 0, 0];
  for (const m of b) if (m > 0) w[m]++; else if (m < 0) k[-m]++;
  return { w, b: k };
}

function looksOf(sans: readonly string[]): Look[] {
  const out: Look[] = [];
  let w = [0, 8, 2, 2, 2, 1, 1], b = [0, 8, 2, 2, 2, 1, 1], kw = 1, kb = 1;
  walkBoard(sans, (s) => {
    const white = s.ply % 2 === 1;
    if (s.took) { if (white) { b = b.slice(); b[s.took]--; } else { w = w.slice(); w[s.took]--; } }
    if (s.became) { const m = (white ? w : b).slice(); m[PAWN]--; m[s.became]++; if (white) w = m; else b = m; }
    if (s.man === KING) { if (white) kw = (s.to >> 3) + 1; else kb = 8 - (s.to >> 3); }
    let pw = 0, pb = 0;
    if (out.length >= FIRST - 1) {
      for (let q = 55; q > 7 && !pw; q--) if (s.b[q] === PAWN) pw = (q >> 3) + 1;
      for (let q = 8; q < 56 && !pb; q++) if (s.b[q] === -PAWN) pb = 8 - (q >> 3);
    }
    let bishops: Look['bishops'] = '';
    if (w[BISHOP] === 1 && b[BISHOP] === 1) { const c = (q: number) => ((q >> 3) + q) & 1; bishops = c(s.b.indexOf(BISHOP)) === c(s.b.indexOf(-BISHOP)) ? 'same' : 'opposite'; }
    out.push({ w, b, kw, kb, pw, pb, bishops, check: out.length >= FIRST - 1 && attacked(s.b, s.b.indexOf(white ? -KING : KING), white ? 1 : -1) });
  });
  return out;
}

type Test = (x: {  from: Look; then: readonly Look[]; white: boolean;  top: boolean;  whiteFirst: boolean }) => boolean;
const pieces = (m: readonly number[]) => m[KNIGHT] + m[BISHOP] + m[ROOK] + m[QUEEN];
const mine = (l: Look, white: boolean) => (white ? l.w : l.b);
const his = (l: Look, white: boolean) => (white ? l.b : l.w);

const down = (kind: (l: Look) => boolean): Test => ({ then, top }) => then.some((l) => kind(l) && mine(l, top)[PAWN] > his(l, top)[PAWN]);
const left = (n: number, b: number, r: number, q: number) => (l: Look) => [l.w, l.b].every((m) => m[KNIGHT] === n && m[BISHOP] === b && m[ROOK] === r && m[QUEEN] === q);
export const EVENTS = {

  'queens-off': ({ from, then, white }) => !!from.w[QUEEN] && !!from.b[QUEEN] && then.some((l) => !l.w[QUEEN] && !l.b[QUEEN] && worth(mine(l, white)) > worth(his(l, white))),

  'two-trades': ({ from, then, white }) => then.some((l) => pieces(from.w) - pieces(l.w) >= 2 && pieces(from.b) - pieces(l.b) >= 2 && worth(mine(l, white)) > worth(his(l, white))),

  'two-pawns-off': ({ from, then }) => then.some((l) => from.w[PAWN] - l.w[PAWN] >= 2 && from.b[PAWN] - l.b[PAWN] >= 2),

  'king-forward': ({ from, then, white }) => (white ? from.kw : from.kb) < 5 && then.some((l) => (white ? l.kw : l.kb) >= 5),

  'pawn-seventh': ({ from, then, white }) => (white ? from.pw : from.pb) < 7 && then.some((l) => (white ? l.pw : l.pb) === 7),
  'to-pawns': down(left(0, 0, 0, 0)),
  'to-rooks': down(left(0, 0, 1, 0)),
  'to-queens': down(left(0, 0, 0, 1)),
  'to-knights': down(left(1, 0, 0, 0)),
  'to-same-bishops': down((l) => l.bishops === 'same' && left(0, 1, 0, 0)(l)),
  'to-opposite-bishops': down((l) => l.bishops === 'opposite' && left(0, 1, 0, 0)(l)),

  'gives-back': ({ then, white }) => then.some((l) => { const a = mine(l, white), b = his(l, white); return a[ROOK] === b[ROOK] && a[QUEEN] === b[QUEEN] && a[KNIGHT] + a[BISHOP] === b[KNIGHT] + b[BISHOP] && a[PAWN] > b[PAWN]; }),

  'takes-pawns': ({ from, then, white }) => his(from, white)[PAWN] > 1 && then.some((l) => his(l, white)[PAWN] <= 1),

  'checks': ({ then, white, whiteFirst }) => { let row = 0; for (let i = white === whiteFirst ? 0 : 1; i < then.length; i += 2) { row = then[i].check ? row + 1 : 0; if (row === 3) return true; } return false; },
} satisfies Record<string, Test>;
export type EventId = keyof typeof EVENTS;

export interface Stand { id: AheadId;  h: Side;  a: number; e: number }

export function aheadIn(sans: readonly string[], ids: readonly AheadId[] = Object.keys(AHEAD) as AheadId[]): Array<Stand & { did: (event: EventId, ahead: boolean) => boolean }> {
  const looks = looksOf(sans), out: Stand[] = [];
  for (const id of ids) {
    const rule: AheadRule = AHEAD[id];
    let since = -1, whose: Side | null = null;
    for (let i = FIRST - 1; i <= looks.length; i++) {
      const l = looks[i];

      if (l && i > FIRST - 1 && l.w === looks[i - 1].w && l.b === looks[i - 1].b) continue;
      const now = !l ? null : fits(rule, l.w, l.b) ? 'white' : fits(rule, l.b, l.w) ? 'black' : null;
      if (whose && now !== whose) { if (i - since >= STANDS) { out.push({ id, h: whose, a: since + 1, e: i }); break; } whose = null; }
      if (now && !whose) { whose = now; since = i; }
    }
  }
  return out.map((s) => ({ ...s, did: (event, ahead) => EVENTS[event]({ from: looks[s.a - 1], then: looks.slice(s.a, s.a + WINDOW), white: (s.h === 'white') === ahead, top: s.h === 'white', whiteFirst: s.a % 2 === 0 }) }));
}
