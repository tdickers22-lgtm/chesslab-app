import { HUBS, PLACES, ROUTES, hubById } from './routes';
import { PREF_SECTIONS, settingRows } from './prefs';
import { THEME_GROUPS } from './puzzleThemes';

export type EntryKind = 'page' | 'setting' | 'theme' | 'set' | 'opening' | 'course' | 'lesson' | 'book' | 'chapter' | 'player' | 'opponent' | 'game';
export interface SearchEntry { kind: EntryKind; label: string; hint: string; to: string; words?: string }

export const KIND_NAME: Record<EntryKind, string> = {
  page: 'Page', setting: 'Setting', theme: 'Puzzle theme', set: 'Your set', opening: 'Your opening', course: 'Course', lesson: 'Lesson',
  book: 'Book', chapter: 'Chapter', player: 'Master games', opponent: 'Your games', game: 'Your games',
};

const sectionName = new Map(PREF_SECTIONS.map((s) => [s.id, s.label]));

export const STATIC_ENTRIES: readonly SearchEntry[] = [
  ...ROUTES.filter((r) => !r.path.includes(':')).map((r) => ({
    kind: 'page' as const, label: r.label, hint: r.description, to: r.path, words: `${r.words ?? ''} ${HUBS.some((h) => h.home === r.path) ? '' : hubById(r.hub).label}` })),
  ...PLACES.map((p) => ({ kind: 'page' as const, label: p.label, hint: p.hint, to: p.to, words: p.words })),
  ...settingRows().map((r) => ({ kind: 'setting' as const, label: r.label, hint: r.note ?? sectionName.get(r.section)!, to: `/settings#${r.id}`, words: `${r.words ?? ''} ${sectionName.get(r.section)}` })),
  ...THEME_GROUPS.flatMap((g) => g.themes.map((t) => ({ kind: 'theme' as const, label: t.label, hint: `Puzzles with this theme`, to: `/puzzles?theme=${t.id}`, words: t.words }))),
];

export const plain = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\u2019']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const ORDER: Record<EntryKind, number> = { page: 0, theme: 0.3, set: 0.2, setting: 0.4, opening: 0.5, player: 0.6, book: 0.7, course: 0.7, chapter: 0.9, lesson: 1, opponent: 2.5, game: 2.5 };

function wordCost(q: string, label: string[], words: string[], hint: string[]): number | null {
  if (label.includes(q)) return 0;
  if (words.includes(q)) return 0.6;
  if (label.some((w) => w.startsWith(q))) return 0.8;
  if (words.some((w) => w.startsWith(q))) return 1.6;
  if (hint.includes(q)) return 2;
  if (hint.some((w) => w.startsWith(q))) return 3;
  if (q.length >= 4 && label.some((w) => w.includes(q))) return 3.5;
  return null;
}

const SMALL = new Set('a an the my i me of in on at to for from with against and or is do how what where show open go'.split(' '));

export function search(entries: readonly SearchEntry[], query: string, limit = 40): SearchEntry[] {
  const q = plain(query);
  if (!q) return query.trim() ? [] : entries.filter((e) => e.kind === 'page').slice(0, limit);
  const asked = q.split(' ');
  const main = asked.filter((w) => !SMALL.has(w));
  const qs = main.length ? main : asked;
  const scored: Array<{ e: SearchEntry; s: number; n: number }> = [];
  entries.forEach((e, n) => {
    const l = plain(e.label), label = l.split(' '), words = plain(e.words ?? '').split(' '), hint = plain(e.hint).split(' ');
    let s = ORDER[e.kind];
    for (const w of qs) {
      const c = wordCost(w, label, words, hint);
      if (c === null) return;
      s += c;
    }
    if (l === q) s -= 1;
    else if (l.startsWith(q)) s -= 0.3;
    s += Math.min(0.4, label.length * 0.04);
    scored.push({ e, s, n });
  });
  scored.sort((a, b) => a.s - b.s || a.n - b.n);
  const seen = new Set<string>();
  return scored.filter(({ e }) => !seen.has(e.to) && seen.add(e.to)).slice(0, limit).map((x) => x.e);
}

export function positionOf(text: string): string | null {
  const [board, side = 'w', castle = '-', ep = '-', half = '0', full = '1'] = text.trim().split(/\s+/);
  const ranks = (board ?? '').split('/');
  if (ranks.length !== 8 || !/^[wb]$/.test(side)) return null;
  const ok = ranks.every((r) => /^[pnbrqkPNBRQK1-8]+$/.test(r) && [...r].reduce((n, c) => n + (Number(c) || 1), 0) === 8);
  if (!ok || (board.match(/K/g) ?? []).length !== 1 || (board.match(/k/g) ?? []).length !== 1) return null;
  return `/games/board?fen=${encodeURIComponent([board, side, castle, ep, half, full].join(' '))}`;
}

export const pasted = (text: string): 'address' | 'position' | null =>
  /^(https?:\/\/|www\.)|^[\w.-]+\.(com|org)\//i.test(text.trim()) ? 'address' : /^[pnbrqk1-8]+(\/[pnbrqk1-8]*){4,}/i.test(text.trim()) ? 'position' : null;

export function gameLinkOf(text: string): string | null {
  const m = /chess\.com\/(?:[a-z]{2}\/)?(?:analysis\/)?(?:game\/)?(live|daily)\/(?:game\/)?(\d{5,})/i.exec(text.trim());
  return m ? `https://www.chess.com/game/${m[1].toLowerCase()}/${m[2]}` : null;
}
