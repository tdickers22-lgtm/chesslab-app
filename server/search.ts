import { db } from './db/index';
import { treeOf } from './repertoire/view';
import { loadCourses } from './routes/courses';
import { masterCollections } from './masters/client';
import type { SearchEntry } from '../shared/search';
import { lessonUrl } from '../shared/courseModules';
import { isMe } from '../shared/identity';

export async function repertoireNames(): Promise<SearchEntry[]> {
  const out: SearchEntry[] = [];
  for (const color of ['white', 'black'] as const) {
    const t = await treeOf(color), seen = new Set<string>();
    for (const n of t.nodes.values()) {
      if (!n.name || !n.path.length || seen.has(n.name)) continue;
      seen.add(n.name);
      out.push({ kind: 'opening', label: n.name, hint: `In your lines with ${color === 'white' ? 'White' : 'Black'}`, to: `/openings?s=lines&color=${color}&m=${n.path.map(encodeURIComponent).join(',')}` });
    }
  }
  return out;
}

export function courseEntries(): SearchEntry[] {
  return loadCourses().filter((c) => !c.library).flatMap((c) => [
    { kind: 'course' as const, label: c.title, hint: c.summary ?? '', to: `/courses/${c.id}` },

    ...c.lessons.map((l) => ({ kind: 'lesson' as const, label: l.title, hint: c.title, to: lessonUrl(c.id, l.id),
      ...(l.words && { words: [l.words, ...(l.games ?? []).flatMap((g) => [g.white, g.black].map((n) => n.split(',')[0]))].join(' ') }) })),
  ]);
}

export function playerEntries(tags: ReadonlyArray<{ tag: string; n: number }>): SearchEntry[] {
  return tags.filter((t) => t.tag.startsWith('players_')).map((t) => {
    const name = t.tag.slice(8).replace(/([a-z])([A-Z])/g, '$1 $2');
    return { kind: 'player' as const, label: name, hint: `${t.n.toLocaleString('en-US')} master games`, to: `/master-games?player=${encodeURIComponent(name)}` };
  });
}

export function opponentEntries(rows: ReadonlyArray<{ name: string; n: number }>): SearchEntry[] {
  return rows.filter((r) => r.name && !isMe(r.name)).map((r) => ({ kind: 'opponent' as const, label: r.name, hint: `${r.n} games against you`, to: `/games?opening=${encodeURIComponent(r.name)}` }));
}

export const setEntries = (): SearchEntry[] => (db.prepare('SELECT name, spec FROM puzzle_sets').all() as Array<{ name: string; spec: string }>)
  .map((x) => ({ kind: 'set' as const, label: x.name, hint: 'Puzzles you put together', to: `/puzzles?${x.spec}`, words: 'set' }));

let kept: { stamp: string; entries: SearchEntry[] } | null = null;
export async function searchIndex(): Promise<SearchEntry[]> {
  const g = db.prepare('SELECT COUNT(*) n, MAX(end_time) t FROM games -- all kinds: a stamp of what is new').get() as { n: number; t: number };
  const r = db.prepare('SELECT COUNT(*) n, MAX(id) t FROM repertoire_moves WHERE active = 1').get() as { n: number; t: number };
  const s = db.prepare("SELECT group_concat(id || name || spec) t FROM puzzle_sets").get() as { t: string | null };
  const stamp = [g.n, g.t, r.n, r.t, s.t].join();
  if (kept?.stamp === stamp) return kept.entries;
  const tags = (await masterCollections().catch(() => [])).filter((t) => t.kind === 'player');
  const met = db.prepare(`SELECT opp_name name, COUNT(*) n FROM games WHERE opp_name IS NOT NULL GROUP BY opp_name HAVING n > 1 ORDER BY n DESC LIMIT 400 -- all kinds`).all() as Array<{ name: string; n: number }>;
  const entries = [...setEntries(), ...await repertoireNames(), ...courseEntries(), ...playerEntries(tags), ...opponentEntries(met)];
  kept = { stamp, entries };
  return entries;
}

export function gameByLink(url: string): string | null {
  return (db.prepare('SELECT id FROM games WHERE url = ? OR url = ?').get(url, url.replace('www.', '')) as { id: string } | undefined)?.id ?? null;
}
