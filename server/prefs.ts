import fs from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from './db/paths';
import { DEFAULT_PREFS, cleanPrefs, isPrefKey, prefProblem, type PrefKey, type Prefs } from '../shared/prefs';

export const prefsPath = (dir: string = resolveDataDir()): string => path.join(dir, 'prefs.json');

function readRaw(file: string): Record<string, unknown> {
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    return typeof doc === 'object' && doc !== null && !Array.isArray(doc) ? doc : {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`[prefs] ${file}: ${(err as Error).message}, the defaults are used`);
    return {};
  }
}

export interface PrefsView {
  prefs: Prefs;

  saved: boolean;
}

export function readPrefs(file: string = prefsPath()): PrefsView {
  return { prefs: { ...DEFAULT_PREFS, ...cleanPrefs(readRaw(file)) }, saved: fs.existsSync(file) };
}

export type PrefsUpdate = { ok: true; view: PrefsView } | { ok: false; problems: string[] };

export function updatePrefs(patch: unknown, file: string = prefsPath()): PrefsUpdate {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return { ok: false, problems: ['send an object of settings'] };
  const problems = Object.entries(patch).map(([k, v]) => prefProblem(k, v)).filter((x): x is string => x !== null);
  if (problems.length) return { ok: false, problems };
  if (fs.existsSync(file)) {

    try { JSON.parse(fs.readFileSync(file, 'utf8')); } catch { fs.renameSync(file, `${file}.unreadable-${Date.now()}`); }
  }
  const doc: Record<string, unknown> = { ...readRaw(file), ...patch };
  for (const k of Object.keys(doc)) if (isPrefKey(k) && doc[k] === DEFAULT_PREFS[k as PrefKey]) delete doc[k];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return { ok: true, view: readPrefs(file) };
}
