import { db } from '../db/index';

export function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return localDate(new Date(y, m - 1, d + n));
}

export function activeDays(): Set<string> {
  const set = new Set((db.prepare(`
    SELECT DISTINCT date(ts/1000,'unixepoch','localtime') d FROM attempts
    UNION SELECT date(ts/1000,'unixepoch','localtime') FROM coach_games WHERE result != 'abandoned'
    UNION SELECT date(last_review/1000,'unixepoch','localtime') FROM srs_cards WHERE last_review IS NOT NULL
    UNION SELECT date(end_time,'unixepoch','localtime') FROM rated_games WHERE time_class IN ('rapid','blitz')`).pluck().all() as Array<string | null>).filter((d) => d !== null));
  for (const row of db.prepare(`SELECT key, value FROM meta WHERE key LIKE 'plan\\_%' ESCAPE '\\'`).all() as Array<{ key: string; value: string }>) {
    try { if (Object.values(JSON.parse(row.value) ?? {}).some(Boolean)) set.add(row.key.slice(5)); } catch {  }
  }
  return set;
}

export function activeInLast(active: ReadonlySet<string>, days: number, today = localDate()): number {
  let n = 0;
  for (let i = 0; i < days; i++) if (active.has(addDays(today, -i))) n++;
  return n;
}
