export type Pawns = Uint8Array;
export const START_PAWNS = (): Pawns => { const p = new Uint8Array(16); p.fill(1 << 1, 0, 8); p.fill(1 << 6, 8, 16); return p; };

export function pawnsOf(fen: string): Pawns {
  const p = new Uint8Array(16);
  fen.split(' ')[0].split('/').forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') { f += Number(ch); continue; }
      if (ch === 'P') p[f] |= 1 << (7 - i); else if (ch === 'p') p[8 + f] |= 1 << (7 - i);
      f++;
    }
  });
  return p;
}

export function walk(p: Pawns, san: string, white: boolean): boolean {
  let end = san.length;
  while (end > 0 && (san[end - 1] === '+' || san[end - 1] === '#' || san[end - 1] === '!' || san[end - 1] === '?')) end--;
  const c0 = san.charCodeAt(0);
  if (c0 === 79 || c0 === 48) return false;
  const takes = san.indexOf('x') > 0, promo = san.indexOf('=');
  if (promo > 0) end = promo;
  const f = san.charCodeAt(end - 2) - 97, r = san.charCodeAt(end - 1) - 49, bit = 1 << r;
  const own = white ? 0 : 8, other = 8 - own;
  if (c0 < 97 || c0 > 104) {
    if (!takes || !(p[other + f] & bit)) return false;
    p[other + f] &= ~bit;
    return true;
  }
  if (!takes) {
    const from = white ? r - 1 : r + 1;
    if (p[own + f] & (1 << from)) p[own + f] &= ~(1 << from);
    else p[own + f] &= ~(1 << (white ? r - 2 : r + 2));
  } else {
    const g = c0 - 97, from = white ? r - 1 : r + 1;
    p[own + g] &= ~(1 << from);
    if (p[other + f] & bit) p[other + f] &= ~bit;

    else if (r === (white ? 5 : 2) && p[other + f] & (1 << from) && passed === (other ? 8 : 0) + f) p[other + f] &= ~(1 << from);
  }
  if (promo < 0) p[own + f] |= bit;
  return true;
}

let passed = -1;

export function walkGame(sans: readonly string[], at: (p: Pawns, ply: number, changed: boolean) => boolean | void): void {
  const p = START_PAWNS();
  passed = -1;
  for (let i = 0; i < sans.length; i++) {
    const white = i % 2 === 0, san = sans[i], c0 = san.charCodeAt(0);
    let two = -1;
    if (c0 >= 97 && c0 <= 104 && san[1] === (white ? '4' : '5') && !(p[(white ? 0 : 8) + c0 - 97] & (1 << (white ? 2 : 5)))) two = (white ? 0 : 8) + c0 - 97;
    const changed = walk(p, san, white);
    passed = two;
    if (at(p, i + 1, changed)) return;
  }
}
