import fs from 'node:fs';
import path from 'node:path';
import type { Statement } from 'better-sqlite3';
import { db, getMeta, setMeta } from '../db/index';

interface Archived { uuid?: string; url?: string; accuracies?: { white?: number; black?: number } }

let put: Statement | null = null;

export function keepTheirAccuracy(records: readonly Archived[]): number {
  put ??= db.prepare('UPDATE games SET cc_acc_white = @w, cc_acc_black = @b WHERE id = @id AND (cc_acc_white IS NOT @w OR cc_acc_black IS NOT @b)');
  let n = 0;
  for (const r of records) {
    const w = r.accuracies?.white, b = r.accuracies?.black, id = r.uuid ?? r.url;
    if (id && Number.isFinite(w) && Number.isFinite(b)) n += put.run({ w, b, id }).changes;
  }
  return n;
}

export async function fillTheirAccuracy(dir: string): Promise<number> {
  if (getMeta('their_accuracy') || !fs.existsSync(dir)) return 0;
  let n = 0;
  for (const f of fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}\.json$/.test(x)).sort()) {
    try {
      const month = JSON.parse(await fs.promises.readFile(path.join(dir, f), 'utf8')) as { games?: Archived[] } | Archived[];
      n += db.transaction(() => keepTheirAccuracy(Array.isArray(month) ? month : month.games ?? []))();
    } catch (err) { console.warn(`[accuracy] ${f} not read:`, String(err)); }
    await new Promise((r) => setImmediate(r));
  }
  setMeta('their_accuracy', JSON.stringify({ games: n, at: Date.now() }));
  return n;
}
