export interface GamePage<G> { games: G[]; total: number; page: number; pageSize: number; kind: string; kinds: Record<string, number>; stats: unknown }

export const REFRESH_PAGES = 10;

export function listQuery(params: URLSearchParams): string {
  const q = new URLSearchParams(params);
  for (const k of ['import', 'page']) q.delete(k);
  if (!q.get('kind')) q.set('kind', 'auto');
  q.sort();
  return q.toString();
}

export function joinPage<G extends { id: string }>(shown: readonly G[], next: readonly G[]): G[] {
  const have = new Set(shown.map((g) => g.id));
  return [...shown, ...next.filter((g) => !have.has(g.id))];
}

export const nextPage = (l: Pick<GamePage<unknown>, 'games' | 'total' | 'page' | 'pageSize'>): number | null =>
  (l.games.length < l.total && l.pageSize > 0 && l.page * l.pageSize < l.total ? l.page + 1 : null);

export const withPage = <P extends GamePage<{ id: string }>>(old: P, next: P): P =>
  ({ ...old, games: joinPage(old.games, next.games), total: next.total, page: next.page });

export function refreshed<P extends GamePage<{ id: string }>>(old: P | null, fresh: P): P {
  if (!old || old.games.length <= fresh.games.length) return fresh;

  const last = old.games.findIndex((g) => g.id === fresh.games[fresh.games.length - 1]?.id);
  return { ...fresh, page: old.page, games: joinPage(fresh.games, old.games.slice(last < 0 ? fresh.games.length : last + 1)).slice(0, Math.max(fresh.total, 0)) };
}

const lists = new Map<string, GamePage<{ id: string }>>();
export function keepList<P extends GamePage<{ id: string }>>(query: string, page: P): void {
  lists.delete(query);
  lists.set(query, page);
  if (lists.size > 6) lists.delete(lists.keys().next().value as string);
}

export function keptList<P extends GamePage<{ id: string }>>(query: string, back: boolean): P | null {
  const l = lists.get(query) as P | undefined;
  return l ? (back ? l : { ...l, page: 1, games: l.games.slice(0, l.pageSize) }) : null;
}
