import type Database from 'better-sqlite3';
import { expectedScore, esLoss } from '../../shared/winprob';

const registered = new WeakSet<Database.Database>();

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'bigint' ? Number(v) : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function registerTruthFns<T extends Database.Database>(db: T): T {
  if (registered.has(db)) return db;
  db.function('es', { deterministic: true }, (cp: unknown) => {
    const c = num(cp);
    return c === null ? null : expectedScore(c);
  });
  db.function('es_loss', { deterministic: true }, (before: unknown, after: unknown) => {
    const b = num(before);
    const a = num(after);
    return b === null || a === null ? null : esLoss(b, a);
  });
  registered.add(db);
  return db;
}

export function hasTruthFns(db: Database.Database): boolean {
  return registered.has(db);
}
