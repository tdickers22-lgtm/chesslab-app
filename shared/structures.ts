import type { Pawns } from './chess/pawnWalk';

export type Side = 'white' | 'black';
export interface Skeleton { own: string; other: string }

export const SKELETONS = {

  closed: { own: 'e4 d3 c2', other: 'e5 d6 c7|c6' },

  caro: { own: 'd4 !e c2|c3|c4', other: '!d c6 e6|e7' },

  duo: { own: 'c4 d4 !e', other: '!e c7|c6 d7|d6' },
  dragon: { own: 'e4 !d c2|c3', other: '!c d6|d7 e7 g6' },
  chain: { own: 'd4 e5', other: 'd5 e6' },

  gambit: { own: 'e5 !f c2|c3', other: '!e d5|d6|d7' },

  nxc6: { own: 'e4|e5 !d c2|c3|c4', other: 'c6 !c7 !c5 !b d5|d6|d7' },

  open: { own: 'e4 !d c2|c3', other: 'd6 !e c7|c6' },
  'closed-sicilian': { own: 'e4 d3 c2|c3', other: 'c5 !c6 d7|d6 e7|e6|e5' },
  isolani: { own: 'd4 !c !e', other: '!d !c e6|e7' },

  rossolimo: { own: 'e4|e5 d2|d3', other: 'c5+c6 !b' },
  carlsbad: { own: 'd4 !c e2|e3', other: 'd5 c7|c6 !e' },
  hanging: { own: 'c4 d4 !b !e', other: '!d' },

  nimzo: { own: 'c3+c4 !b d4', other: 'c7|c6|c5 d7|d6|d5 e6|e5' },
  exchange: { own: 'd4 !e c2|c3', other: 'd5 !e c7|c6' },
  maroczy: { own: 'c4 e4 !d', other: '!c d6|d7 e7|e6' },

  benoni: { own: 'd5 e4', other: 'c5 d6' },

  small: { own: 'd4 c2|c3|c4', other: 'b6 c7 d7|d6 e6' },
} as const satisfies Record<string, Skeleton>;
export type StructureId = keyof typeof SKELETONS;

type Test = (p: Pawns) => boolean;
function compile(s: Skeleton, flip: boolean): Test {
  const parts: Array<[number, number, number]> = [];
  for (const [text, own] of [[s.own, true], [s.other, false]] as const) {
    const at = own === !flip ? 0 : 8;
    for (const raw of text.split(' ')) {
      const no = raw[0] === '!', t = no ? raw.slice(1) : raw, f = t.charCodeAt(0) - 97;
      const bits = t.split(/[|+]/).reduce((b, q) => (q[1] ? b | (1 << (flip ? 8 - Number(q[1]) : Number(q[1]) - 1)) : b), 0);
      parts.push([at + f, bits || 255, no ? 0 : t.includes('+') ? 2 : 1]);
    }
  }
  return (p) => { for (const [i, bits, kind] of parts) { const on = p[i] & bits; if (kind === 0 ? on !== 0 : kind === 1 ? on === 0 : on !== bits) return false; } return true; };
}

const TESTS = new Map<string, { white: Test; black: Test }>(Object.entries(SKELETONS).map(([id, s]) => [id, { white: compile(s, false), black: compile(s, true) }]));

export function match(id: string, p: Pawns): Side | null {
  const t = TESTS.get(id);
  return !t ? null : t.white(p) ? 'white' : t.black(p) ? 'black' : null;
}

export const flipSan = (san: string): string => san.replace(/[1-8]/g, (d) => String(9 - Number(d)));
