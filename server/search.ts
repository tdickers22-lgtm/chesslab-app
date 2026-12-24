import fs from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';
import { db } from './db/index';
import './repertoire/tree';
import { DATA_DIR, REPO_DATA_DIR } from './db/paths';
import { loadCourses } from './routes/courses';
import { masters } from './masters/index';
import type { SearchEntry } from '../shared/search';
import { lessonUrl } from '../shared/courseModules';
import { isMe } from '../shared/identity';

let named: Array<{ name: string; moves: string[] }> | null = null;
function openings() {
  if (named) return named;
  const dir = [path.join(DATA_DIR, 'openings'), path.join(REPO_DATA_DIR, 'openings')].find((d) => fs.existsSync(d));
  named = !dir ? [] : ['a', 'b', 'c', 'd', 'e'].flatMap((f) => fs.readFileSync(path.join(dir, `${f}.tsv`), 'utf8').split('\n').slice(1).filter(Boolean).map((l) => {
    const [, name, pgn] = l.split('\t');
    return { name, moves: (pgn ?? '').trim().split(/\s+/).filter((t) => t && !/^\d+\.+$/.test(t)) };
  }));
  return named;
}

const key = (fen: string) => fen.split(' ').slice(0, 3).join(' ');

export function repertoireNames(): SearchEntry[] {
  const rows = db.prepare('SELECT color, fen, san FROM repertoire_moves').all() as Array<{ color: 'white' | 'black'; fen: string; san: string }>;
  return (['white', 'black'] as const).flatMap((color) => {
    const next = new Map<string, Map<string, string>>();
    for (const r of rows) {
      if (r.color !== color) continue;
      try { const c = new Chess(r.fen); c.move(r.san); const k = key(r.fen); (next.get(k) ?? next.set(k, new Map()).get(k)!).set(r.san, key(c.fen())); } catch {  }
    }
    if (!next.size) return [];
    const start = key(new Chess().fen());
    const names = openings().filter((o) => { let at: string | undefined = start; for (const m of o.moves) { at = next.get(at)?.get(m); if (!at) return false; } return true; });
    return names.map((o) => ({ kind: 'opening' as const, label: o.name, hint: `In your lines with ${color === 'white' ? 'White' : 'Black'}`, to: `/openings?color=${color}` }));
  });
}

export function courseEntries(): SearchEntry[] {
  return loadCourses().filter((c) => !c.library).flatMap((c) => [
    { kind: 'course' as const, label: c.title, hint: c.summary ?? '', to: `/courses/${c.id}` },
    ...c.lessons.map((l) => ({ kind: 'lesson' as const, label: l.title, hint: c.title, to: lessonUrl(c.id, l.id) })),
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
export function searchIndex(): SearchEntry[] {
  const g = db.prepare('SELECT COUNT(*) n, MAX(end_time) t FROM games -- all kinds: a stamp of what is new').get() as { n: number; t: number };
  const r = db.prepare('SELECT COUNT(*) n, MAX(id) t FROM repertoire_moves').get() as { n: number; t: number };
  const s = db.prepare("SELECT group_concat(id || name || spec) t FROM puzzle_sets").get() as { t: string | null };
  const stamp = [g.n, g.t, r.n, r.t, s.t].join();
  if (kept?.stamp === stamp) return kept.entries;
  const m = masters();
  const tags = m ? m.prepare("SELECT tag, COUNT(*) n FROM tags WHERE tag LIKE 'players%' GROUP BY tag").all() as Array<{ tag: string; n: number }> : [];
  const met = db.prepare(`SELECT opp_name name, COUNT(*) n FROM games WHERE opp_name IS NOT NULL GROUP BY opp_name HAVING n > 1 ORDER BY n DESC LIMIT 400 -- all kinds`).all() as Array<{ name: string; n: number }>;
  const entries = [...setEntries(), ...repertoireNames(), ...courseEntries(), ...playerEntries(tags), ...opponentEntries(met)];
  kept = { stamp, entries };
  return entries;
}

export function gameByLink(url: string): string | null {
  return (db.prepare('SELECT id FROM games WHERE url = ? OR url = ?').get(url, url.replace('www.', '')) as { id: string } | undefined)?.id ?? null;
}
