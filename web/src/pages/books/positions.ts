import { Chess } from 'chess.js';

export interface BookMoves {
  n: number; title: string; page: number; end: number; opening?: string;

  moves: string; fen?: string;

  at: Array<[number, number]>;
}
export interface Diagram {
  page: number;

  at: [number, number, number];
  game?: number; ply?: number;
  fen?: string;  side?: false;
}
export interface Positions { pages: number; games: BookMoves[]; diagrams: Diagram[] }

const kept = new Map<string, Promise<Positions | null>>();
export function positionsOf(slug: string): Promise<Positions | null> {
  let p = kept.get(slug);
  if (!p) {
    p = fetch(`/books/${slug}.json`).then((r) => (r.ok ? r.json() as Promise<Positions> : null)).catch(() => null);
    kept.set(slug, p);
    void p.then((x) => { if (!x) kept.delete(slug); });
  }
  return p;
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export interface Shown {
  title: string; note?: string; start: string;
   sans: string[];
   own: { from: number; sans: string[] } | null;
   at: number;
  game?: BookMoves;
   diagram?: Diagram;
}
export const movesShown = (s: Shown): string[] => (s.own ? [...s.sans.slice(0, s.own.from), ...s.own.sans] : s.sans);

export function fromDiagram(p: Positions, d: Diagram): Shown | null {
  const game = d.game === undefined ? undefined : p.games.find((g) => g.n === d.game);
  if (game) return { ...fromGame(game, d.ply ?? 0), diagram: d };
  if (!d.fen) return null;
  const same = p.diagrams.filter((x) => x.page === d.page), i = same.indexOf(d);
  return { title: same.length > 1 ? `Diagram ${i + 1} on page ${d.page}` : `Diagram on page ${d.page}`, start: d.fen, sans: [], own: null, at: 0, diagram: d };
}
export const fromGame = (g: BookMoves, at: number): Shown => {
  const sans = g.moves ? g.moves.split(' ') : [];
  return { title: g.title, note: g.opening, start: g.fen ?? START, sans, own: null, at: Math.min(at, sans.length), game: g };
};
export const diagramsOn = (p: Positions, page: number): Diagram[] => p.diagrams.filter((d) => d.page === page);

export const gameOn = (p: Positions, page: number): BookMoves | undefined => p.games.filter((g) => g.moves && g.page <= page && page <= g.end).at(-1);

export function openOn(p: Positions, page: number): Shown | null {
  const d = diagramsOn(p, page)[0], g = gameOn(p, page);

  if (g && g.page === page) return fromGame(g, 0);
  return (d && fromDiagram(p, d)) ?? (g ? fromGame(g, g.at.filter(([at]) => at <= page).at(-1)?.[1] ?? 0) : null);
}

export const pageOfMove = (g: BookMoves, at: number): number => g.at.filter(([, before]) => before < at).at(-1)?.[0] ?? g.page;

export const nextOnBoard = (p: Positions, page: number): number | null =>
  [...p.diagrams.map((d) => d.page), ...p.games.filter((g) => g.moves).map((g) => g.page)].filter((x) => x > page).sort((a, b) => a - b)[0] ?? null;

export function play(s: Shown, san: string): Shown {
  const now = movesShown(s);
  if (now[s.at] === san) return { ...s, at: s.at + 1 };
  const from = s.own ? Math.min(s.own.from, s.at) : s.at, own = [...now.slice(from, s.at), san];

  if (own.every((m, i) => s.sans[from + i] === m)) return { ...s, own: null, at: s.at + 1 };
  return { ...s, own: { from, sans: own }, at: s.at + 1 };
}
export const backToBook = (s: Shown): Shown => (s.own ? { ...s, own: null, at: s.own.from } : s);

export interface Step { fen: string; last?: [string, string]; uci?: string }

export function stepsOf(start: string, sans: readonly string[]): Step[] {
  const c = new Chess(start), out: Step[] = [{ fen: start }];
  for (const san of sans) { try { const m = c.move(san); out.push({ fen: c.fen(), last: [m.from, m.to], uci: m.from + m.to + (m.promotion ?? '') }); } catch { break; } }
  return out;
}

export function otherSide(fen: string): string | null {
  const f = fen.split(' '); f[1] = f[1] === 'w' ? 'b' : 'w'; f[3] = '-';
  try { const c = new Chess(f.join(' ')); return c.fen(); } catch { return null; }
}

export const pliesBefore = (fen: string): number => { const f = fen.split(' '); return 2 * (Math.max(1, Number(f[5]) || 1) - 1) + (f[1] === 'b' ? 1 : 0); };
