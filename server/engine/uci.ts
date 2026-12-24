import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import fs from 'node:fs';
import type { EngineEval } from '../../shared/types';
import { engineBinary } from './binary';

export interface SearchOpts { movetime?: number; depth?: number; nodes?: number; multipv?: number; searchmoves?: string[]; useSelectedMove?: boolean;

  fresh?: boolean }

export interface SearchProgress {

  depth: number;
  seldepth: number | null;
  nodes: number | null;
  nps: number | null;

  timeMs: number | null;

  lines: EngineEval[];
}

export interface SearchHooks {
  onInfo?: (progress: SearchProgress) => void;

  onEnd?: (stats: { nodes: number; ms: number }) => void;
  signal?: AbortSignal;
}

export const UCI_MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export type EnginePriority = 'interactive' | 'background';

export const TASKPOLICY = '/usr/sbin/taskpolicy';

let taskpolicyMemo: boolean | null = null;
function taskpolicyAvailable(): boolean {
  if (taskpolicyMemo === null) {
    try { fs.accessSync(TASKPOLICY, fs.constants.X_OK); taskpolicyMemo = true; } catch { taskpolicyMemo = false; }
  }
  return taskpolicyMemo;
}

export interface SpawnPlan { command: string; args: string[] }

export function engineSpawnPlan(
  priority: EnginePriority,
  env: { platform?: NodeJS.Platform; bin?: string; hasTaskpolicy?: boolean } = {},
): SpawnPlan {
  const bin = env.bin ?? engineBinary();
  const platform = env.platform ?? process.platform;
  if (priority === 'background' && platform === 'darwin' && (env.hasTaskpolicy ?? taskpolicyAvailable())) {
    return { command: TASKPOLICY, args: ['-b', bin] };
  }
  return { command: bin, args: [] };
}

const LIVE_ENGINES = new Set<Engine>();

let refuseNewEngines = false;

export function killAllEngines(opts: { final?: boolean } = {}): number {
  if (opts.final) refuseNewEngines = true;
  const n = LIVE_ENGINES.size;
  for (const e of [...LIVE_ENGINES]) { try { e.quit(); } catch {  } }
  LIVE_ENGINES.clear();
  return n;
}

export function liveEngineCount(): number { return LIVE_ENGINES.size; }

process.once('exit', () => {
  for (const e of LIVE_ENGINES) { try { e.kill(); } catch {  } }
});

export interface UciInfo {
  depth: number;
  seldepth: number | null;
  multipv: number;
  nodes: number | null;
  nps: number | null;
  timeMs: number | null;
  cp: number | null;
  mate: number | null;

  bound: 'lower' | 'upper' | null;
  pv: string[];
}

const INT_FIELDS: Record<string, keyof UciInfo> = {
  depth: 'depth', seldepth: 'seldepth', multipv: 'multipv', nodes: 'nodes', nps: 'nps', time: 'timeMs',
};

export function parseInfo(line: string): UciInfo | null {
  if (!line.startsWith('info ')) return null;
  const at = line.indexOf(' pv ');
  if (at < 0) return null;
  const head = line.slice(5, at).trim().split(/\s+/);
  const pv = line.slice(at + 4).trim().split(/\s+/).filter(Boolean);
  if (!pv.length) return null;
  const out: UciInfo = { depth: 0, seldepth: null, multipv: 1, nodes: null, nps: null, timeMs: null, cp: null, mate: null, bound: null, pv };
  for (let i = 0; i < head.length; i++) {
    const tok = head[i];
    const field = INT_FIELDS[tok];
    if (field) {
      const n = parseInt(head[i + 1], 10);
      if (Number.isFinite(n)) (out as unknown as Record<string, number>)[field] = n;
      i++;
    } else if (tok === 'score') {
      const kind = head[i + 1];
      const n = parseInt(head[i + 2], 10);
      if (kind === 'cp' && Number.isFinite(n)) out.cp = n;
      else if (kind === 'mate' && Number.isFinite(n)) out.mate = n;
      i += 2;
      if (head[i + 1] === 'lowerbound' || head[i + 1] === 'upperbound') {
        out.bound = head[i + 1] === 'lowerbound' ? 'lower' : 'upper';
        i++;
      }
    } else if (tok === 'lowerbound' || tok === 'upperbound') {
      out.bound = tok === 'lowerbound' ? 'lower' : 'upper';
    }
  }
  return out;
}

export function foldInfo(lines: Map<number, EngineEval>, info: UciInfo): boolean {
  if (info.bound) return false;
  const prev = lines.get(info.multipv);
  if (prev && info.depth < prev.depth) return false;
  lines.set(info.multipv, { cp: info.cp, mate: info.mate, depth: info.depth, pv: info.pv, bestMove: info.pv[0] });
  return true;
}

export class AbortError extends Error {
  constructor(message = 'search aborted') { super(message); this.name = 'AbortError'; }
}

interface Pending { pred: (l: string) => boolean; resolve: (l: string) => void; reject: (e: Error) => void }

export interface EngineOpts {

  priority?: EnginePriority;

  bin?: string;
}

export class Engine {
  private proc: ChildProcessWithoutNullStreams;
  private buffer = '';
  private pending: Pending[] = [];
  private collectors: ((line: string) => void)[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  readonly priority: EnginePriority;
  dead = false;
  ready: Promise<void>;

  constructor(private options: Record<string, string | number> = {}, opts: EngineOpts = {}) {
    if (refuseNewEngines) throw new Error('engines are shut down in this process');
    this.priority = opts.priority ?? 'interactive';
    const plan = engineSpawnPlan(this.priority, opts.bin ? { bin: opts.bin } : {});
    this.proc = spawn(plan.command, plan.args);
    LIVE_ENGINES.add(this);
    this.proc.on('error', (e) => this.die(`spawn/error: ${e.message}`));
    this.proc.on('exit', (code, sig) => this.die(`exited (code ${code}, signal ${sig})`));
    this.proc.stdin.on('error', () => this.die('stdin error'));
    this.proc.stdout.on('data', (d: Buffer) => {
      this.buffer += d.toString();
      let idx;
      while ((idx = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        for (const c of this.collectors) c(line);
        if (this.pending.length) {
          this.pending = this.pending.filter((p) => { if (p.pred(line)) { p.resolve(line); return false; } return true; });
        }
      }
    });
    this.send('uci');
    for (const [k, v] of Object.entries({ Threads: 1, Hash: 64, ...options })) this.send(`setoption name ${k} value ${v}`);
    this.ready = this.waitFor((l) => l === 'uciok').then(() => this.isReady());
    this.ready.catch(() => {  });
  }

  get pid(): number | undefined { return this.proc.pid; }

  get startOptions(): Readonly<Record<string, string | number>> { return this.options; }

  private die(reason: string) {
    if (this.dead) return;
    this.dead = true;
    LIVE_ENGINES.delete(this);
    const err = new Error(`stockfish engine died: ${reason}`);
    for (const p of this.pending) p.reject(err);
    this.pending = [];
    this.collectors = [];
    this.kill();
  }

  kill() { try { this.proc.kill('SIGKILL'); } catch {  } }

  send(cmd: string) { if (!this.dead) { try { this.proc.stdin.write(cmd + '\n'); } catch { this.die('write failed'); } } }

  private waitFor(pred: (line: string) => boolean): Promise<string> {
    if (this.dead) return Promise.reject(new Error('engine is dead'));
    return new Promise((resolve, reject) => this.pending.push({ pred, resolve, reject }));
  }

  async isReady() { this.send('isready'); await this.waitFor((l) => l === 'readyok'); }

  setOption(name: string, value: string | number) { this.send(`setoption name ${name} value ${value}`); }

  async evaluate(fen: string, opts: SearchOpts = {}, hooks: SearchHooks = {}): Promise<EngineEval[]> {

    const run = () => this.runSearch(fen, opts, hooks);
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }

  private async runSearch(fen: string, opts: SearchOpts, hooks: SearchHooks): Promise<EngineEval[]> {
    if (this.dead) throw new Error('engine is dead');
    if (hooks.signal?.aborted) throw new AbortError();
    const searchmoves = opts.searchmoves ?? [];
    for (const m of searchmoves) {
      if (!UCI_MOVE_RE.test(m)) throw new Error(`searchmoves: not a UCI move: ${JSON.stringify(m)}`);
    }
    await this.ready;
    if (hooks.signal?.aborted) throw new AbortError();

    const multipv = searchmoves.length ? Math.min(opts.multipv ?? 1, searchmoves.length) : (opts.multipv ?? 1);
    if (opts.fresh) this.send('ucinewgame');
    this.setOption('MultiPV', multipv);
    this.send(`position fen ${fen}`);
    const infos: Map<number, EngineEval> = new Map();
    const stats = { seldepth: null as number | null, nodes: null as number | null, nps: null as number | null, timeMs: null as number | null };
    const onInfo = hooks.onInfo;
    const collect = (line: string) => {
      const info = parseInfo(line);
      if (!info) return;
      if (info.nodes !== null) {
        stats.nodes = info.nodes;
        stats.nps = info.nps;
        stats.timeMs = info.timeMs;
        stats.seldepth = info.seldepth;
      }
      if (!foldInfo(infos, info) || !onInfo) return;
      const lines = [...infos.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
      try { onInfo({ depth: lines[0]?.depth ?? 0, ...stats, lines }); } catch {  }
    };
    this.collectors.push(collect);

    const timeoutMs = (opts.movetime ? opts.movetime * 3 : 30000) + 5000;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    const timer = setTimeout(() => {
      this.send('stop');
      graceTimer = setTimeout(() => this.die('evaluate timed out'), 3000);
    }, timeoutMs);
    const onAbort = () => this.send('stop');
    hooks.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const limits: string[] = [];
      if (opts.depth) limits.push(`depth ${opts.depth}`);
      if (opts.nodes) limits.push(`nodes ${Math.floor(opts.nodes)}`);
      if (opts.movetime) limits.push(`movetime ${opts.movetime}`);
      if (!limits.length) limits.push('depth 16');

      if (searchmoves.length) limits.push(`searchmoves ${searchmoves.join(' ')}`);
      const started = performance.now();
      this.send(`go ${limits.join(' ')}`);
      const bestLine = await this.waitFor((l) => l.startsWith('bestmove'));
      hooks.onEnd?.({ nodes: stats.nodes ?? 0, ms: performance.now() - started });
      const best = bestLine.split(' ')[1];
      const out = [...infos.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
      if (searchmoves.length) {

        const allowed = new Set(searchmoves);
        if (!allowed.has(best) || out.length === 0 || out.some((l) => !allowed.has(l.bestMove))) {
          throw new Error(`searchmoves: no legal move among ${searchmoves.join(' ')} (bestmove ${best})`);
        }
      }
      if (opts.useSelectedMove) {

        if (!UCI_MOVE_RE.test(best)) throw new Error('Stockfish returned no move');
        return [out.find(line => line.bestMove === best) ?? { cp: 0, mate: null, depth: 0, pv: [best], bestMove: best }];
      }
      if (out.length === 0) out.push({ cp: 0, mate: null, depth: 0, pv: [best], bestMove: best });
      return out;
    } finally {
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      hooks.signal?.removeEventListener('abort', onAbort);
      this.collectors = this.collectors.filter((f) => f !== collect);
    }
  }

  quit() { this.die('quit'); }
}

export interface PoolOptions {

  priority?: EnginePriority;

  idleMs?: number;

  keepIdle?: number;
}

export interface WithOpts {

  prefer?: unknown;
}

export interface PoolStats { size: number; live: number; free: number; busy: number; waiting: number; priority: EnginePriority }

const DEFAULT_IDLE_MS = Math.max(1000, Number(process.env.ENGINE_IDLE_MS) || 3 * 60_000);

export class EnginePool {
  private free: Engine[] = [];
  private waiters: Array<{ resolve: (e: Engine) => void; reject: (err: Error) => void }> = [];
  private all: Engine[] = [];
  private idleSince = new Map<Engine, number>();
  private reapTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  readonly priority: EnginePriority;
  private readonly idleMs: number;
  private readonly keepIdle: number;

  constructor(private size: number, private options: Record<string, string | number> = {}, poolOpts: PoolOptions = {}) {
    this.size = Math.max(1, Math.floor(size) || 1);
    this.priority = poolOpts.priority ?? 'interactive';
    this.idleMs = Math.max(0, poolOpts.idleMs ?? DEFAULT_IDLE_MS);
    this.keepIdle = Math.max(0, poolOpts.keepIdle ?? 1);
  }

  async init(count: number = this.size) {
    while (!this.closed && this.all.length < Math.min(count, this.size)) {
      const e = this.spawnOne();
      this.free.push(e);
      this.idleSince.set(e, Date.now());
    }
    this.armReaper();
    await Promise.all(this.all.map((e) => e.ready.catch(() => {})));
  }

  private spawnOne(): Engine {
    const e = new Engine(this.options, { priority: this.priority });
    this.all.push(e);
    return e;
  }

  private drop(e: Engine): void {
    this.all = this.all.filter((x) => x !== e);
    this.free = this.free.filter((x) => x !== e);
    this.idleSince.delete(e);
    try { e.quit(); } catch {  }
  }

  acquire(opts: WithOpts = {}): Promise<Engine> {
    if (this.closed) return Promise.reject(new Error('engine pool is closed'));

    for (const d of this.free.filter((x) => x.dead)) this.drop(d);
    const preferred = opts.prefer as Engine | undefined;
    let e: Engine | undefined;
    const at = preferred ? this.free.indexOf(preferred) : -1;
    if (at >= 0) e = this.free.splice(at, 1)[0];
    else e = this.free.pop();
    if (e) { this.idleSince.delete(e); return Promise.resolve(e); }
    if (this.all.length < this.size) {
      try { return Promise.resolve(this.spawnOne()); } catch (err) { return Promise.reject(err); }
    }
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  release(e: Engine) {
    if (e.dead || this.closed) {
      this.drop(e);
      if (this.closed) return;
      const w = this.waiters.shift();
      if (w) {
        try { w.resolve(this.spawnOne()); } catch (err) { w.reject(err as Error); }
      }
      return;
    }
    const w = this.waiters.shift();
    if (w) { w.resolve(e); return; }
    this.free.push(e);
    this.idleSince.set(e, Date.now());
    this.armReaper();
  }

  async with<T>(fn: (e: Engine) => Promise<T>, opts: WithOpts = {}): Promise<T> {
    let e = await this.acquire(opts);
    if (e.dead) { this.drop(e); e = this.spawnOne(); }
    try { return await fn(e); }
    finally { this.release(e); }
  }

  reapIdle(now: number = Date.now()): number {
    let quit = 0;

    const idle = [...this.free].sort((a, b) => (this.idleSince.get(a) ?? 0) - (this.idleSince.get(b) ?? 0));
    for (const e of idle) {
      if (this.free.length <= this.keepIdle) break;
      if (now - (this.idleSince.get(e) ?? now) < this.idleMs) break;
      this.drop(e);
      quit++;
    }
    return quit;
  }

  private armReaper(): void {
    if (this.reapTimer || this.closed || this.free.length <= this.keepIdle) return;
    this.reapTimer = setTimeout(() => {
      this.reapTimer = null;
      this.reapIdle();
      this.armReaper();
    }, this.idleMs + 50);
    this.reapTimer.unref?.();
  }

  stats(): PoolStats {
    return { size: this.size, live: this.all.length, free: this.free.length, busy: this.all.length - this.free.length, waiting: this.waiters.length, priority: this.priority };
  }

  quit() {
    this.closed = true;
    if (this.reapTimer) clearTimeout(this.reapTimer);
    this.reapTimer = null;
    for (const e of this.all) e.quit();
    this.all = [];
    this.free = [];
    this.idleSince.clear();

    for (const w of this.waiters.splice(0)) w.reject(new Error('engine pool is closed'));
  }
}

export function scoreCp(ev: EngineEval, sideToMove: 'w' | 'b'): number {
  let cp: number;
  if (ev.mate !== null) cp = ev.mate > 0 ? 10000 - Math.abs(ev.mate) : -10000 + Math.abs(ev.mate);
  else cp = ev.cp ?? 0;
  return sideToMove === 'w' ? cp : -cp;
}
