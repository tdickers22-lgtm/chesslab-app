import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import type { MasterCollection, MasterFound, MasterNext, MasterPlan, MasterQuery, MasterStatus } from '../../shared/masters';
import { MASTERS_PATH } from './index';
import type { Ask } from './worker';

const QUIET_MS = 5 * 60_000, SLOW_MS = 30_000;
let worker: Worker | null = null, quiet: ReturnType<typeof setTimeout> | null = null, nextId = 0;
const waiting = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

export const haveMasters = (): boolean => existsSync(MASTERS_PATH);
function start(): Worker {
  const w = new Worker(new URL('./thread.mjs', import.meta.url), { execArgv: [] });
  w.on('message', (m: { id: number; ok?: unknown; error?: string }) => {
    const x = waiting.get(m.id);
    if (!x) return;
    waiting.delete(m.id); clearTimeout(x.timer);

    if (!waiting.size) w.unref();
    if (m.error !== undefined) x.no(new Error(m.error)); else x.ok(m.ok);
  });
  w.on('error', (e) => { if (worker === w) gone(e as Error); });
  w.on('exit', () => { if (worker === w) gone(new Error('the search of the master games stopped')); });
  return w;
}
function gone(e: Error): void {
  worker = null;
  for (const [id, x] of waiting) { clearTimeout(x.timer); waiting.delete(id); x.no(e); }
}
export function stopMasters(): void {
  if (quiet) clearTimeout(quiet);
  const w = worker;
  quiet = null;
  gone(new Error('the search of the master games stopped'));
  void w?.terminate();
}
function ask<T>(a: Ask): Promise<T> {
  worker ??= start();
  if (quiet) clearTimeout(quiet);
  quiet = setTimeout(stopMasters, QUIET_MS);
  quiet.unref();
  const id = ++nextId;
  return new Promise<T>((ok, no) => {
    const timer = setTimeout(() => { waiting.delete(id); no(new Error('the master games took too long')); }, SLOW_MS);
    timer.unref();
    waiting.set(id, { ok: ok as (v: unknown) => void, no, timer });
    worker!.ref();
    worker!.postMessage({ id, ask: a });
  });
}

export const searchMasters = (q: MasterQuery): Promise<MasterFound> => ask({ what: 'search', q });
export const masterStatus = (): Promise<MasterStatus> => (haveMasters() ? ask({ what: 'status' }) : Promise.resolve({ available: false, games: 0, ready: false }));
export const masterCollections = (): Promise<MasterCollection[]> => (haveMasters() ? ask({ what: 'collections' }) : Promise.resolve([]));

const kept = new Map<string, Promise<unknown>>();
function once<T>(what: 'next' | 'plan', moves: string[]): Promise<T | null> {
  if (!haveMasters()) return Promise.resolve(null);
  const k = `${what} ${moves.join(' ')}`;
  let v = kept.get(k) as Promise<T | null> | undefined;
  if (!v) {
    v = ask<T | null>({ what, moves });
    if (kept.size > 5_000) kept.clear();
    kept.set(k, v);
    v.then((x) => { if (!x) kept.delete(k); }, () => kept.delete(k));
  }
  return v;
}

export const masterNext = (moves: string[]): Promise<MasterNext | null> => once('next', moves);

export const masterPlan = (moves: string[]): Promise<MasterPlan | null> => once('plan', moves);
