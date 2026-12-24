import type { Statement } from 'better-sqlite3';
import { db } from '../db/index';

let stmt: Statement | null = null;
export function mistakesStamp(): string {
  stmt ??= db.prepare(`SELECT COALESCE(MAX(id), 0) || '.' || COUNT(*) || '.' || COALESCE(SUM(severity IS 'none'), 0) || '.' || COALESCE(SUM(severity IS 'blunder'), 0) || '.' || COALESCE(SUM(cp_loss), 0) || '.' || (SELECT COUNT(*) FROM rated_games) FROM mistakes`).pluck();
  return stmt.get() as string;
}
