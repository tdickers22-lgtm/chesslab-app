import type Database from 'better-sqlite3';
import type { EngineEval } from '../../shared/types';
import { UCI_MOVE_RE, type SearchOpts } from './uci';

export interface Budget {

  depth: number;

  multipv: number;

  searchmoves?: string[];
}

export const MIN_DEPTH = 1;
export const MAX_DEPTH = 40;
export const MAX_MULTIPV = 8;

export const FACT_DEPTH = 18;

export const EVAL_KEY_VERSION = 'e1';

export class BudgetError extends Error {}

export function normalizeBudget(b: Budget): Budget {
  if (!b || typeof b !== 'object') throw new BudgetError('budget: not an object');
  if ('movetime' in (b as object)) throw new BudgetError('budget: movetime is not allowed in a fact budget (depth only)');
  const { depth, multipv } = b;
  if (!Number.isInteger(depth) || depth < MIN_DEPTH || depth > MAX_DEPTH) throw new BudgetError(`budget: depth must be an integer ${MIN_DEPTH} to ${MAX_DEPTH}, got ${depth}`);
  if (!Number.isInteger(multipv) || multipv < 1 || multipv > MAX_MULTIPV) throw new BudgetError(`budget: multipv must be an integer 1 to ${MAX_MULTIPV}, got ${multipv}`);
  const out: Budget = { depth, multipv };
  if (b.searchmoves && b.searchmoves.length) {
    for (const m of b.searchmoves) {
      if (typeof m !== 'string' || !UCI_MOVE_RE.test(m)) throw new BudgetError(`budget: not a UCI move: ${JSON.stringify(m)}`);
    }
    out.searchmoves = [...new Set(b.searchmoves)].sort();
    out.multipv = Math.min(multipv, out.searchmoves.length);
  }
  return out;
}

export function budget(depth: number = FACT_DEPTH, multipv = 1, searchmoves?: string[]): Budget {
  return normalizeBudget({ depth, multipv, ...(searchmoves && searchmoves.length ? { searchmoves } : {}) });
}

export function fenKey(fen: string): string {
  const f = fen.trim().split(/\s+/);
  if (f.length < 2) throw new BudgetError(`fenKey: not a FEN: ${JSON.stringify(fen)}`);
  return [f[0], f[1], f[2] ?? '-', f[3] ?? '-', f[4] ?? '0'].join(' ');
}

export function evalKey(fen: string, b: Budget): string {
  const n = normalizeBudget(b);
  return `${EVAL_KEY_VERSION}|${fenKey(fen)}|d${n.depth}|m${n.multipv}|s${n.searchmoves ? n.searchmoves.join(',') : '-'}`;
}

export function searchOpts(b: Budget): SearchOpts {
  const n = normalizeBudget(b);
  return { depth: n.depth, multipv: n.multipv, ...(n.searchmoves ? { searchmoves: n.searchmoves } : {}) };
}

export interface EngineFact {
  fen: string;
  budget: Budget;
  key: string;
  evals: EngineEval[];

  reached: number;
  cached: boolean;
  ts: number;
}

export interface FactCache {
  get(key: string): string | undefined;
  put(key: string, payload: string, ts: number): void;
}

export interface FactDeps {

  run(fen: string, opts: SearchOpts): Promise<EngineEval[]>;
  cache?: FactCache;
  now?: () => number;
}

export async function factEval(fen: string, b: Budget, deps: FactDeps): Promise<EngineFact> {
  const n = normalizeBudget(b);
  const key = evalKey(fen, n);
  const hit = deps.cache?.get(key);
  if (hit) {
    try {
      const p = JSON.parse(hit) as { evals: EngineEval[]; ts: number };
      if (Array.isArray(p.evals) && p.evals.length) {
        return { fen, budget: n, key, evals: p.evals, reached: maxDepth(p.evals), cached: true, ts: p.ts };
      }
    } catch {  }
  }
  const evals = await deps.run(fen, searchOpts(n));
  const ts = (deps.now ?? Date.now)();
  deps.cache?.put(key, JSON.stringify({ evals, ts, budget: n }), ts);
  return { fen, budget: n, key, evals, reached: maxDepth(evals), cached: false, ts };
}

function maxDepth(evals: EngineEval[]): number {
  return evals.reduce((m, e) => Math.max(m, e.depth ?? 0), 0);
}

export function sqliteFactCache(db: Database.Database): FactCache {
  const get = db.prepare('SELECT payload FROM engine_cache WHERE key = ?');
  const put = db.prepare(
    'INSERT INTO engine_cache (key, payload, created_ts) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, created_ts = excluded.created_ts',
  );
  return {
    get: (key) => (get.get(key) as { payload: string } | undefined)?.payload,
    put: (key, payload, ts) => { put.run(key, payload, ts); },
  };
}
