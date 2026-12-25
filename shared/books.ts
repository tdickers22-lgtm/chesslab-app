export interface BookPlace {

  page: number; at: number;

  seen: Array<[number, number]>;

  read: number[];
}
export type BookPlaces = Record<string, BookPlace>;

export interface BookFacts {

  ratings: Array<{ id: string; rating: number; n: number }>;

  problems: Array<{ color: 'white' | 'black'; name: string; path: string[]; n: number; score: number; expected: number }>;
  openings: Array<{ color: 'white' | 'black'; name: string; path: string[]; n: number; score: number }>;
  games: BookGame[];
}

export interface BookGame {
  slug: string; n: number; title: string; page: number;

  color: 'white' | 'black'; opening: string;

  plies: number; times: number;
}

export function withPage(runs: ReadonlyArray<readonly [number, number]>, page: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const [a, b] of [...runs, [page, page] as const].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}

export const pagesIn = (runs: ReadonlyArray<readonly [number, number]>, a: number, b: number): number =>
  runs.reduce((n, [x, y]) => n + Math.max(0, Math.min(y, b) - Math.max(x, a) + 1), 0);

export const READ_SHARE = 0.8;
export function chapterRead(place: BookPlace | undefined, page: number, end: number): boolean {
  if (!place) return false;
  if (place.read.includes(page)) return true;
  if (place.read.includes(-page)) return false;
  return pagesIn(place.seen, page, end) >= Math.ceil((end - page + 1) * READ_SHARE);
}
export function tick(read: readonly number[], page: number, on: boolean): number[] {
  return [...read.filter((p) => Math.abs(p) !== page), on ? page : -page];
}

export const openingTag = (name: string): string => name.replace(/['\u2019]/g, '').replace(/[:,]/g, ' ').trim().replace(/\s+/g, '_');
