import { endgamePage } from '../../../../shared/endgames';
import { openingName } from '../../../../shared/puzzleSet';
import { PUZZLE_THEMES, themeName } from '../../../../shared/puzzleThemes';
import { ROUTES } from '../../../../shared/routes';

export interface Practice { code: string; label: string; to: string }

const listed = (names: string[]): string => names.map((n, i) => (i ? n.toLowerCase() : n)).join(names.length > 2 ? ', ' : ' and ');

export function practiceOf(code: string): Practice | null {
  const kind = code[0], id = code.slice(2);
  if (kind === 'e') {
    const page = endgamePage(id);
    return page && { code, label: page.label, to: `/endgames/${id}` };
  }
  if (kind === 'p') {
    const themes = id.split(',');
    if (!themes.every((t) => PUZZLE_THEMES.some((x) => x.id === t))) return null;
    return { code, label: `Puzzles: ${listed(themes.map(themeName)).toLowerCase()}`, to: `/puzzles?theme=${id}` };
  }
  if (kind === 'o') return { code, label: `Puzzles: ${openingName(id)}`, to: `/puzzles?opening=${encodeURIComponent(id)}` };
  if (kind === 'm') {
    const path = `/puzzles/${id}`, route = ROUTES.find((r) => r.path === path);
    return route ? { code, label: route.label, to: path } : null;
  }
  if (kind === 'w' || kind === 'b') {
    const sans = id.split(',').filter(Boolean);
    return sans.length ? { code, label: `Your lines after ${sans.map((x, i) => (i % 2 ? x : `${i / 2 + 1}.${x}`)).join(' ')}`, to: `/openings?s=lines&color=${kind === 'w' ? 'white' : 'black'}&m=${sans.join(',')}` } : null;
  }
  return null;
}

export const practicesOf = (codes: readonly string[] | undefined): Practice[] =>
  (codes ?? []).map(practiceOf).filter((p): p is Practice => p !== null);
