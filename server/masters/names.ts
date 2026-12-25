export function plainName(name: string): string {
  const t = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/ß/g, 'ss').replace(/[^a-z0-9,\s-]+/g, ' ').replace(/\s*,\s*/, ', ').replace(/\s+/g, ' ').trim();
  if (t.includes(',')) return t.replace(/,\s*$/, ',');
  const words = t.split(' ');
  return words.length > 1 ? `${words[words.length - 1]}, ${words.slice(0, -1).join(' ')}` : `${t},`;
}

export interface NameRow { id: number; plain: string; n: number }
export interface Names { rows: readonly NameRow[];  by: Map<string, NameRow[]>; surnames: string[] }
export function namesIndex(rows: readonly NameRow[]): Names {
  const by = new Map<string, NameRow[]>();
  for (const r of rows) { const s = r.plain.slice(0, r.plain.indexOf(',')); (by.get(s) ?? by.set(s, []).get(s)!).push(r); }
  return { rows, by, surnames: [...by.keys()].sort() };
}
export interface Found { ids: number[]; games: number;  exact: boolean }
const fits = (typed: string, word: string): boolean => word.startsWith(typed) || (word.length === 1 && typed.startsWith(word));

export function findNames(x: Names, typed: string): Found {
  const words = plainName(`${typed.replace(/,/g, ' ')},`).replace(',', '').split(' ').filter(Boolean), got = new Set<NameRow>();
  const add = (rows: readonly NameRow[], rest: readonly string[]) => { for (const r of rows) { const first = r.plain.slice(r.plain.indexOf(',') + 2).split(' '); if (rest.every((w) => first.some((f) => f && fits(w, f)))) got.add(r); } };
  const all = (exact: boolean): Found => ({ ids: [...got].map((r) => r.id), games: [...got].reduce((s, r) => s + r.n, 0), exact });
  if (!words.length || words.join('').length < 2) return { ids: [], games: 0, exact: false };

  for (let k = words.length; k > 0 && !got.size; k--) {
    add(x.by.get(words.slice(0, k).join(' ')) ?? [], words.slice(k));
    if (k < words.length) add(x.by.get(words.slice(-k).join(' ')) ?? [], words.slice(0, -k));
  }
  if (got.size) return all(true);
  for (const [part, rest] of [[words.join(' '), []], [words[words.length - 1], words.slice(0, -1)], [words[0], words.slice(1)]] as Array<[string, string[]]>) {
    if (got.size || part.length < 3) continue;
    let lo = 0, hi = x.surnames.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (x.surnames[mid] < part) lo = mid + 1; else hi = mid; }
    for (; lo < x.surnames.length && x.surnames[lo].startsWith(part); lo++) add(x.by.get(x.surnames[lo])!, rest);
  }
  return all(false);
}
