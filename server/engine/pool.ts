import { EnginePool, type Engine, type EnginePriority, type PoolStats, type WithOpts } from './uci';
import { slot, type EngineSlot } from './slot';
import { getConfig } from '../config';
import { syzygyOptions } from '../tablebase/local';

export const MAX_BURST = 4;

const SHARED_SIZE = Math.max(1, Number(process.env.ENGINE_SHARED_SIZE) || 2);
const SHARED_THREADS = Math.max(1, Number(process.env.ENGINE_SHARED_THREADS) || 2);
const ANALYSIS_SIZE = Math.max(1, Number(process.env.ENGINE_ANALYSIS_SIZE) || 4);
const HASH = Math.max(16, Number(process.env.ENGINE_HASH) || 256);

const ANALYSIS_HASH = Math.max(16, Number(process.env.ENGINE_ANALYSIS_HASH) || 32);

type WithFn = (fn: (engine: any) => Promise<any>, opts?: WithOpts) => Promise<any>;
export interface WithPool {
  with: WithFn;

  lease: WithFn;
}

export function slotted<P extends { with: WithFn }>(pool: P, gate: EngineSlot = slot): P & WithPool {
  const inner: WithFn = pool.with.bind(pool);
  const viaSlot: WithFn = (fn, opts) => gate.run(() => inner(fn, opts));
  pool.with = viaSlot as P['with'];
  return Object.assign(pool, { lease: inner });
}

export class PriorityPool implements WithPool {
  private pools: Partial<Record<EnginePriority, EnginePool>> = {};

  constructor(
    readonly name: string,
    private readonly make: (priority: EnginePriority) => EnginePool,
    private readonly gate: EngineSlot = slot,
  ) {}

  pool(priority: EnginePriority = this.gate.enginePriority()): EnginePool {
    return (this.pools[priority] ??= this.make(priority));
  }

  with<T>(fn: (e: Engine) => Promise<T>, opts?: WithOpts): Promise<T> {

    return this.gate.run(() => this.pool(this.gate.enginePriority()).with(fn, opts));
  }

  lease<T>(fn: (e: Engine) => Promise<T>, opts?: WithOpts): Promise<T> {
    return this.pool(this.gate.enginePriority()).with(fn, opts);
  }

  async init(): Promise<void> {  }

  stats(): Partial<Record<EnginePriority, PoolStats>> {
    const out: Partial<Record<EnginePriority, PoolStats>> = {};
    for (const [k, p] of Object.entries(this.pools) as Array<[EnginePriority, EnginePool]>) out[k] = p.stats();
    return out;
  }

  quit(): void {
    for (const p of Object.values(this.pools)) { try { p?.quit(); } catch {  } }
    this.pools = {};
  }
}

let shared: PriorityPool | null = null;
let analysis: PriorityPool | null = null;

export function sharedPool(): PriorityPool {

  if (!shared) {
    shared = new PriorityPool('shared', (priority) => new EnginePool(SHARED_SIZE, { Threads: SHARED_THREADS, Hash: HASH, ...syzygyOptions() }, { priority }));
  }
  return shared;
}

export function analysisPool(): PriorityPool {
  if (!analysis) {
    analysis = new PriorityPool('analysis', (priority) => new EnginePool(
      priority === 'interactive' ? Math.max(ANALYSIS_SIZE, MAX_BURST) : ANALYSIS_SIZE,
      { Threads: 1, Hash: ANALYSIS_HASH, ...syzygyOptions() },
      { priority },
    ));
  }
  return analysis;
}

export function warmAnalysisEngines(): void {
  if (process.env.ENGINE_PREWARM === '0') return;
  analysisPool().pool('interactive').init(getConfig().engine.burst).catch(() => {  });
}

export function analysisConcurrency(): number { return ANALYSIS_SIZE; }

export function engineStats(): Record<string, Partial<Record<EnginePriority, PoolStats>>> {
  return { shared: shared?.stats() ?? {}, analysis: analysis?.stats() ?? {} };
}

export function shutdownEngines(): void {
  for (const p of [shared, analysis]) { try { p?.quit(); } catch {  } }
  shared = null;
  analysis = null;
}
