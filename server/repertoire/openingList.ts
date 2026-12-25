import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, REPO_DATA_DIR } from '../db/paths';

export interface Named { name: string; moves: string[] }
let list: Named[] | null = null;
export function namedOpenings(): Named[] {
  if (list) return list;
  const dir = [path.join(DATA_DIR, 'openings'), path.join(REPO_DATA_DIR, 'openings')].find((d) => fs.existsSync(path.join(d, 'a.tsv')));
  list = !dir ? [] : ['a', 'b', 'c', 'd', 'e'].flatMap((f) => fs.readFileSync(path.join(dir, `${f}.tsv`), 'utf8').split('\n').slice(1).filter(Boolean).map((l) => {
    const [, name, pgn] = l.split('\t');
    return { name, moves: (pgn ?? '').trim().split(/\s+/).filter((t) => t && !/^\d+\.+$/.test(t)) };
  }));
  return list;
}

export function nameParts(name: string): { family: string; variation: string | null } {
  const at = name.indexOf(':');
  if (at < 0) return { family: name.trim(), variation: null };
  return { family: name.slice(0, at).trim(), variation: name.slice(at + 1).split(',')[0].trim() || null };
}
