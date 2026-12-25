import { chapterRead, openingTag, type BookFacts, type BookPlace, type BookPlaces } from '../../../../shared/books';
import { endgamePage } from '../../../../shared/endgames';
import { themeName } from '../../../../shared/puzzleThemes';
import { bookOf, BOOKS, chapterAt, type Book, type Chapter } from './catalogue';
import { practiceOf, type Practice } from './practice';

export interface Pick { book: Book; chapter: Chapter; why: string; practice: Practice }

const pct = (v: number): string => `${Math.round(100 * v)}%`;
const side = (c: 'white' | 'black'): string => (c === 'white' ? 'White' : 'Black');

export const spoken = (name: string): string => name.replace(/:\s*/, ', ');
const drill = (color: string, path: readonly string[]): string => `/openings?color=${color}&m=${path.map(encodeURIComponent).join(',')}`;

export const isRead = (places: BookPlaces, book: Book, chapter: Chapter): boolean => chapterRead(places[book.slug], chapter.page, chapterAt(book, chapter.page)!.end);

export function lastRead(places: BookPlaces): { book: Book; place: BookPlace } | null {
  return Object.entries(places).flatMap(([slug, place]) => { const book = bookOf(slug); return book ? [{ book, place }] : []; }).sort((a, b) => b.place.at - a.place.at)[0] ?? null;
}

function chaptersFor(places: BookPlaces, fits: (code: string) => number): Array<{ book: Book; chapter: Chapter; code: string }> {
  return BOOKS.filter((b) => !b.older).flatMap((book) => book.chapters.flatMap((chapter) => (chapter.practice ?? []).map((code) => ({ book, chapter, code, fit: fits(code) }))))
    .filter((x) => x.fit > 0 && !isRead(places, x.book, x.chapter)).sort((a, b) => b.fit - a.fit);
}

export function openingFit(code: string, name: string): number {
  if (!code.startsWith('o:')) return 0;
  const tag = openingTag(name), of = code.slice(2), family = openingTag(name.split(':')[0]);
  if (tag === of) return of.length;
  return of !== family && tag.startsWith(`${of}_`) ? of.length : 0;
}

export function pickNow(facts: BookFacts, places: BookPlaces): Pick[] {
  const lines: Pick[] = [], rest: Pick[] = [], used = new Set<string>();
  const add = (to: Pick[], options: ReturnType<typeof chaptersFor>, make: (code: string) => { why: string; practice: Practice | null }) => {
    const hit = options.find((x) => !used.has(`${x.book.slug}:${x.chapter.page}`)), m = hit && make(hit.code);
    if (!hit || !m?.practice) return false;
    used.add(`${hit.book.slug}:${hit.chapter.page}`);
    to.push({ book: hit.book, chapter: hit.chapter, why: m.why, practice: m.practice });
    return true;
  };
  for (const p of facts.problems) {
    if (lines.length === 2) break;
    add(lines, chaptersFor(places, (c) => openingFit(c, p.name)), () => ({
      why: `As ${side(p.color)} in the ${spoken(p.name)}, you score ${pct(p.score)} over ${p.n} games. The ratings said ${pct(p.expected)}.`,
      practice: { code: 'line', label: 'Drill this line', to: drill(p.color, p.path) },
    }));
  }
  const codes = [...new Set(BOOKS.flatMap((b) => b.chapters.flatMap((c) => c.practice ?? [])))];
  const lowest = (kind: 'e' | 'p', least: number) => {
    const of = new Map(codes.filter((c) => c[0] === kind).flatMap((c) => (kind === 'e' ? [[endgamePage(c.slice(2))?.section, c] as const] : c.slice(2).split(',').map((t) => [`theme.${t}`, c] as const))));
    return facts.ratings.filter((r) => r.n >= least && of.has(r.id)).sort((a, b) => a.rating - b.rating).map((r) => ({ ...r, code: of.get(r.id)! }));
  };
  for (const r of lowest('e', 10)) {
    const page = practiceOf(r.code);
    if (page && add(rest, chaptersFor(places, (c) => (endgamePage(c.slice(2))?.section === r.id && c[0] === 'e' ? 1 : 0)), () => ({ why: `Your rating in ${page.label.charAt(0).toLowerCase() + page.label.slice(1)} is ${r.rating} after ${r.n} positions. No other kind of ending is lower.`, practice: page }))) break;
  }
  for (const r of lowest('p', 20)) {
    const theme = r.id.slice(6);
    if (add(rest, chaptersFor(places, (c) => (c[0] === 'p' && c.slice(2).split(',').includes(theme) ? 1 : 0)), () => ({ why: `Your rating in puzzles on ${themeName(theme).toLowerCase()} is ${r.rating} after ${r.n} of them, the lowest of the themes these books teach.`, practice: practiceOf(`p:${theme}`) }))) break;
  }

  return [lines[0], rest[0], lines[1], rest[1]].filter((x): x is Pick => !!x);
}
