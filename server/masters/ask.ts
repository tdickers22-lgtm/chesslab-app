import type { Understood } from '../../shared/masters';

export interface Knows {

  player(words: string): { games: number; exact: boolean };

  opening(words: string): { name: string; moves: string[];  whole: boolean } | null;
}
const SAN = /^(?:O-O(?:-O)?|0-0(?:-0)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=?[QRBN])?)[+#]?[!?]*$/;
const cleanSan = (t: string): string => t.replace(/[!?]+$/, '').replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O');
const SPEAKS = /\b(defen[cs]e|gambit|opening|attack|variation|system|game|countergambit|accepted|declined)\b/i;
const FILL = new Set(['vs', 'v', 'against', 'versus', 'and', '-', 'games', 'by', 'in', 'the', 'with', 'of', 'from']);

export interface Asked { ways: Understood[]; other: Array<{ label: string; q: string }> }

const KNOWN = 50;
export function readBox(raw: string, knows: Knows): Asked {
  const out: Understood = { players: [], opening: null, eco: null, years: null, left: [] };
  let text = ` ${raw.replace(/[\u2013\u2014]/g, '-').replace(/\s+/g, ' ').trim()} `;

  text = text.replace(/\s(1[4-9]\d\d|20\d\d)\s?(?:-|to|until)\s?(1[4-9]\d\d|20\d\d)(?=\s)/i, (_, a: string, b: string) => { out.years = [Math.min(+a, +b), Math.max(+a, +b)]; return ' '; });
  if (!out.years) text = text.replace(/\s(since|after|before|until)\s(1[4-9]\d\d|20\d\d)(?=\s)/i, (_, w: string, y: string) => { out.years = /since|after/i.test(w) ? [+y, 9999] : [0, +y]; return ' '; });
  if (!out.years) text = text.replace(/\s(1[4-9]\d0|20\d0)s(?=\s)/, (_, y: string) => { out.years = [+y, +y + 9]; return ' '; });
  if (!out.years) text = text.replace(/\s(1[4-9]\d\d|20\d\d)(?=\s)/, (_, y: string) => { out.years = [+y, +y]; return ' '; });

  const words: string[] = [], moves: string[] = [];
  for (const t of text.replace(/(\d+)\.(\.\.)?\s*/g, ' ').trim().split(' ').filter(Boolean)) {
    const w = t.replace(/^[(]+|[);]+$/g, '');
    if (SAN.test(w)) moves.push(cleanSan(w));
    else if (/^[A-Ea-e]\d\d$/.test(w) && !out.eco) out.eco = w.toUpperCase();
    else words.push(w);
  }
  if (moves.length) out.opening = { name: null, moves };
  const said = words.join(' ').trim(), way = (x: Partial<Understood>): Understood => ({ ...out, ...x });
  if (!said) return { ways: [out], other: [] };

  type Open = NonNullable<ReturnType<Knows['opening']>>;
  const player = (s: string) => knows.player(s), opening = (s: string) => (out.opening ? null : knows.opening(s));
  const open = (o: Open) => ({ opening: { name: o.name, moves: o.moves } });

  for (const cut of [said.split(/\s+(?:vs\.?|v\.?|against|versus)\s+|\s+-\s+/i), player(said).games ? [] : said.split(',')]) {
    const two = cut.map((s) => s.trim()).filter(Boolean);
    if (two.length === 2 && two.every((s) => player(s).games > 0)) return { ways: [way({ players: two })], other: [] };
  }
  const tries: Array<{ way: Understood; worth: number; label: string; q: string }> = [];
  const p = player(said), o = opening(said), known = (x: { games: number; exact: boolean }) => x.exact && x.games >= KNOWN;
  if (p.games) tries.push({ way: way({ players: [said] }), worth: known(p) ? 10 : p.exact ? 4 : 5, label: `The player ${said}`, q: `player: ${said}` });
  if (o) tries.push({ way: way(open(o)), worth: SPEAKS.test(said) && o.whole ? 11 : o.whole ? 9 : SPEAKS.test(said) ? 7 : 3, label: o.name, q: o.name });

  const w = said.replace(/,/g, ' ').split(/\s+/).filter((x) => !FILL.has(x.toLowerCase()));
  for (let k = 1; k < w.length; k++) {
    const a = w.slice(0, k).join(' '), b = w.slice(k).join(' ');
    for (const [who, what] of [[a, b], [b, a]]) { const x = player(who), y = opening(what); if (x.exact && y?.whole) tries.push({ way: way({ players: [who], ...open(y) }), worth: known(x) ? 8 : 2, label: '', q: '' }); }
    if (player(a).exact && player(b).exact) tries.push({ way: way({ players: [a, b] }), worth: known(player(a)) && known(player(b)) ? 8.5 : 1, label: '', q: '' });
  }
  tries.sort((a, b) => b.worth - a.worth);

  const part = way({ left: [] });
  for (const x of w) { if (!part.players.length && player(x).exact) part.players = [x]; else part.left.push(x); }
  return { ways: [...tries.map((t) => t.way), part], other: tries.slice(1).filter((t) => t.label && t.worth >= 9).map(({ label, q }) => ({ label, q })) };
}
