import { db } from '../db/index';

const YEAR_S = 365 * 86_400;
const FILLER = new Set(['variation', 'variations', 'defense', 'game', 'opening', 'system', 'other', 'with', 'the']);

const SAME: ReadonlyArray<[RegExp, string]> = [
  [/\bindian game\b/g, 'indian defense'], [/\bqueens pawn opening\b/g, 'queens pawn game'], [/\bkings pawn opening\b/g, 'kings pawn game'],
  [/\bpetrovs defense\b/g, 'russian game'], [/\bgiuoco piano game\b/g, 'italian game giuoco piano'], [/\breti opening\b/g, 'zukertort opening'],
];
const plain = (s: string): string => {
  let t = s.toLowerCase().replace(/['\u2019.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  for (const [from, to] of SAME) t = t.replace(from, to);
  return t;
};
const KIND = /^(.*?\b(?:defense|game|opening|gambit accepted|gambit declined|gambit|attack))\b ?(.*)$/;

export function matchOpenings(tags: readonly string[], his: ReadonlyArray<{ name: string; n: number }>): Map<string, number> {
  const mine = his.map((h) => { const p = plain(h.name); return { text: ` ${p} `, words: new Set(p.split(' ')), n: h.n }; });
  const out = new Map<string, number>();
  for (const tag of tags) {
    const p = plain(tag);
    if (/Other_variations$/.test(tag) || p.split(' ').every((w) => FILLER.has(w))) continue;
    const cut = KIND.exec(p);
    const family = cut ? cut[1] : p, rest = (cut?.[2] ?? '').split(' ').filter((w) => w && !FILLER.has(w));
    let n = 0;
    for (const m of mine) if (m.text.includes(` ${family} `) && rest.every((w) => m.words.has(w))) n += m.n;
    if (n) out.set(tag, n);
  }
  return out;
}

let kept: { key: string; map: Map<string, number> } | null = null;

export function myOpenings(names: ReadonlyArray<{ tag: string }>): Map<string, number> {
  const last = (db.prepare('SELECT MAX(end_time) t FROM rated_games').get() as { t: number | null }).t ?? 0;
  const key = `${last}:${names.length}`;
  if (kept?.key !== key) {
    const his = db.prepare('SELECT opening_name name, COUNT(*) n FROM rated_games WHERE opening_name IS NOT NULL AND end_time > ? GROUP BY opening_name').all(last - YEAR_S) as Array<{ name: string; n: number }>;
    kept = { key, map: matchOpenings(names.map((x) => x.tag), his) };
  }
  return kept.map;
}
