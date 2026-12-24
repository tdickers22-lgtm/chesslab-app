import { hasPage, pathOf } from '../../../shared/routes';
import { gameLinkOf, pasted, positionOf, search, type SearchEntry } from '../../../shared/search';

export function answers(all: readonly SearchEntry[], q: string, found: { link: string; id: string | null } | null): SearchEntry[] {
  const board = positionOf(q);
  const link = gameLinkOf(q);
  const game = link && found?.link === link ? found : null;
  if (board) return [{ kind: 'page', label: 'Open this position', hint: 'On the analysis board', to: board }];
  if (game) return game.id
    ? [{ kind: 'game', label: 'Open this game', hint: 'It is in your games', to: `${pathOf('Games')}/${game.id}` }]
    : [{ kind: 'page', label: 'Import this game', hint: 'It is not in ChessLab yet. Paste its PGN', to: `${pathOf('Games')}?import=1` }];
  if (link) return [];
  const kind = pasted(q);
  if (kind === 'address') return [{ kind: 'page', label: 'Import a game', hint: 'Paste its PGN, or a lichess link', to: `${pathOf('Games')}?import=1` }];
  if (kind === 'position') return [];
  const hits = search(all, q);
  const text = q.trim();
  if (text.length < 3) return hits;
  const named: SearchEntry[] = [
    { kind: 'opponent', label: `Your games with \u201c${text}\u201d`, hint: 'An opponent or an opening', to: `${pathOf('Games')}?opening=${encodeURIComponent(text)}` },
    ...(hasPage('Classics') ? [{ kind: 'player' as const, label: `Master games of \u201c${text}\u201d`, hint: 'Any player in the 2.7 million games', to: `${pathOf('Classics')}?player=${encodeURIComponent(text)}` }] : []),
  ];
  const have = new Set(hits.map((h) => h.to));
  return [...hits, ...named.filter((e) => !have.has(e.to))];
}
