import { Chess } from 'chess.js';
import { AbortError, Engine, type SearchHooks, type SearchOpts, type SearchProgress } from './uci';
import { fenKey } from './budget';
import { boardLines, sideOf, terminalOf, type BoardLine, type TerminalKind } from './display';
import { syzygyOptions } from '../tablebase/local';
import { getConfig } from '../config';
import type { EngineEval } from '../../shared/types';

export const LIVE_DEFAULT_DEPTH = 22;
export const LIVE_MAX_DEPTH = 30;
export const LIVE_DEFAULT_MULTIPV = 3;
export const LIVE_MAX_MULTIPV = 5;
export const LIVE_TIME_MS = 12_000;
export const LIVE_INFINITE_TIME_MS = 60_000;
export const LIVE_HASH = 128;

export const LIVE_FIRST_DEPTH = 6;
const CACHE_SIZE = Math.max(16, Number(process.env.LIVE_CACHE_SIZE) || 3000);

export interface LiveSnapshot {
  fen: string;

  depth: number;
  seldepth: number | null;
  nodes: number | null;
  nps: number | null;
  lines: BoardLine[];

  cpWhite: number | null;
  mate: number | null;
  scoreText: string | null;

  terminal: TerminalKind | null;

  cached: boolean;
}

export interface LiveRequest { fen: string; multipv: number; depth: number; timeMs: number }

export interface LiveHandlers {
  info(s: LiveSnapshot): void;
  done(s: LiveSnapshot): void;

  preempted(): void;
  error(message: string): void;
}

export interface LiveHandle {

  cancel(): void;

  finished: Promise<void>;
}

export interface LiveEngineLike {
  evaluate(fen: string, opts: SearchOpts, hooks: SearchHooks): Promise<EngineEval[]>;
  quit(): void;
  readonly dead: boolean;
}

export interface LiveDeps {
  makeEngine: (threads: number) => LiveEngineLike;
  threads: () => number;
  now: () => number;

  throttleMs: number;
  cacheSize: number;

  idleMs: number;

  graceMs: number;
}

export function defaultLiveDeps(): LiveDeps {
  return {
    makeEngine: (threads) => new Engine({ Threads: threads, Hash: LIVE_HASH, ...syzygyOptions() }, { priority: 'interactive' }),
    threads: () => getConfig().engine.liveThreads,
    now: () => Date.now(),
    throttleMs: 200,
    cacheSize: CACHE_SIZE,
    idleMs: 5 * 60_000,
    graceMs: 5_000,
  };
}

export function parseLiveQuery(q: Record<string, unknown>): LiveRequest | { error: string } {
  const fen = typeof q.fen === 'string' ? q.fen.trim() : '';
  if (!fen) return { error: 'need ?fen=' };
  try { new Chess(fen); } catch { return { error: 'invalid FEN' }; }
  const int = (v: unknown, def: number, lo: number, hi: number) => {
    const n = Math.floor(Number(v));
    return v === undefined || v === '' || !Number.isFinite(n) ? def : Math.min(hi, Math.max(lo, n));
  };
  const multipv = int(q.multipv, LIVE_DEFAULT_MULTIPV, 1, LIVE_MAX_MULTIPV);
  const infinite = q.infinite === '1' || q.infinite === 'true';
  const depth = infinite ? LIVE_MAX_DEPTH : int(q.depth ?? q.maxDepth, LIVE_DEFAULT_DEPTH, 1, LIVE_MAX_DEPTH);
  return { fen, multipv, depth, timeMs: depth > LIVE_DEFAULT_DEPTH ? LIVE_INFINITE_TIME_MS : LIVE_TIME_MS };
}

const cacheKey = (fen: string, multipv: number) => `${fenKey(fen)}|m${multipv}`;

export function liveSnapshot(fen: string, p: Omit<SearchProgress, 'timeMs'> & { timeMs?: number | null }, cached = false): LiveSnapshot {
  const lines = boardLines(fen, p.lines);
  const top = lines[0];
  return {
    fen,
    depth: top?.depth ?? 0,
    seldepth: p.seldepth ?? null,
    nodes: p.nodes ?? null,
    nps: p.nps ?? null,
    lines,
    cpWhite: top ? top.cpWhite : null,
    mate: top ? top.mate : null,
    scoreText: top ? top.scoreText : null,
    terminal: null,
    cached,
  };
}

interface Active {
  req: LiveRequest;
  h: LiveHandlers;
  ac: AbortController;
  state: 'running' | 'preempted' | 'cancelled' | 'over';
}

export interface LiveStats { searching: boolean; engine: boolean; cache: number; searches: number; cacheAnswers: number; preempted: number; respawns: number }

export class LiveAnalysis {
  private engine: LiveEngineLike | null = null;
  private engineThreads = 0;
  private current: Active | null = null;
  private lastEnd = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly cache = new Map<string, LiveSnapshot>();
  private counts = { searches: 0, cacheAnswers: 0, preempted: 0, respawns: 0 };

  constructor(private readonly deps: LiveDeps = defaultLiveDeps()) {}

  start(req: LiveRequest, h: LiveHandlers): LiveHandle {
    let chess: Chess;
    try { chess = new Chess(req.fen); } catch {
      safe(() => h.error('invalid FEN'));
      return { cancel() {}, finished: Promise.resolve() };
    }

    const term = terminalOf(chess, sideOf(req.fen));
    if (term) {
      const snap: LiveSnapshot = {
        fen: req.fen, depth: 0, seldepth: null, nodes: null, nps: null, lines: [],
        cpWhite: term.cpWhite, mate: null, scoreText: term.scoreText, terminal: term.terminal, cached: false,
      };
      safe(() => h.info(snap));
      safe(() => h.done(snap));
      return { cancel() {}, finished: Promise.resolve() };
    }
    const key = cacheKey(req.fen, req.multipv);
    const cached = this.cacheGet(key);
    if (cached && cached.depth >= req.depth) {
      this.counts.cacheAnswers++;
      const snap = { ...cached, fen: req.fen, cached: true };
      safe(() => h.info(snap));
      safe(() => h.done(snap));
      return { cancel() {}, finished: Promise.resolve() };
    }

    if (this.current) this.preempt(this.current);
    const a: Active = { req, h, ac: new AbortController(), state: 'running' };
    this.current = a;
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    if (cached) safe(() => h.info({ ...cached, fen: req.fen, cached: true }));
    const finished = this.run(a, key, cached).catch(() => {  }).finally(() => {
      if (this.current === a) this.current = null;
      this.lastEnd = this.deps.now();
      this.armIdle();
    });
    return { cancel: () => this.cancel(a), finished };
  }

  private preempt(a: Active): void {
    if (a.state !== 'running') return;
    a.state = 'preempted';
    this.counts.preempted++;
    safe(() => a.h.preempted());
    a.ac.abort();
  }

  private cancel(a: Active): void {
    if (a.state !== 'running') return;
    a.state = 'cancelled';
    a.ac.abort();
  }

  private ensureEngine(): LiveEngineLike {
    const threads = Math.max(1, Math.floor(this.deps.threads()) || 1);
    if (!this.engine || this.engine.dead || this.engineThreads !== threads) {
      try { this.engine?.quit(); } catch {  }
      this.engine = null;
      this.engine = this.deps.makeEngine(threads);
      this.engineThreads = threads;
    }
    return this.engine;
  }

  private async run(a: Active, key: string, cached: LiveSnapshot | null): Promise<void> {
    const { fen } = a.req;

    const floor = Math.max(cached?.depth ?? 0, Math.min(LIVE_FIRST_DEPTH, a.req.depth) - 1);
    let stats: Omit<SearchProgress, 'lines' | 'depth'> = { seldepth: null, nodes: null, nps: null, timeMs: null };
    let pending: SearchProgress | null = null;
    let sentAt = -Infinity;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      if (a.state !== 'running' || !pending) return;

      const snap = liveSnapshot(fen, pending);
      pending = null;
      if (snap.depth <= floor || !snap.lines.length) return;
      sentAt = this.deps.now();
      safe(() => a.h.info(snap));
    };
    const onInfo = (p: SearchProgress) => {
      stats = { seldepth: p.seldepth, nodes: p.nodes, nps: p.nps, timeMs: p.timeMs };
      if (a.state !== 'running') return;
      if (p.depth <= floor || !p.lines.length) return;
      pending = p;
      const wait = sentAt + this.deps.throttleMs - this.deps.now();
      if (wait <= 0) {

        if (timer) { clearTimeout(timer); timer = null; }
        flush();
      } else if (!timer) { timer = setTimeout(flush, wait); timer.unref?.(); }
    };
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        let engine: LiveEngineLike;
        try { engine = this.ensureEngine(); } catch (err) {
          if (a.state === 'running') { a.state = 'over'; safe(() => a.h.error(`the live engine cannot start: ${(err as Error).message}`)); }
          return;
        }
        try {
          this.counts.searches++;
          const evals = await engine.evaluate(fen, { depth: a.req.depth, movetime: a.req.timeMs, multipv: a.req.multipv }, { onInfo, signal: a.ac.signal });
          if (timer) { clearTimeout(timer); timer = null; }
          if (a.state !== 'running') return;
          const final = liveSnapshot(fen, { depth: evals[0]?.depth ?? 0, ...stats, lines: evals });
          if (final.lines.length) this.remember(key, final);
          a.state = 'over';
          const best = cached && cached.depth > final.depth ? { ...cached, fen, cached: true } : final;
          safe(() => a.h.done(best));
          return;
        } catch (err) {
          if (timer) { clearTimeout(timer); timer = null; }

          if (err instanceof AbortError || a.state !== 'running') return;

          if (engine.dead && attempt === 0) { this.counts.respawns++; this.engine = null; continue; }
          a.state = 'over';
          safe(() => a.h.error(`the live engine failed: ${(err as Error).message}`));
          return;
        }
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  warm(): void {
    if (this.current) return;
    try { this.ensureEngine(); } catch { return;  }
    this.armIdle();
  }

  peek(fen: string, multipv: number, minDepth: number): LiveSnapshot | null {
    let key: string;
    try { key = cacheKey(fen, multipv); } catch { return null; }
    const hit = this.cacheGet(key);
    return hit && hit.depth >= minDepth ? { ...hit, fen, cached: true } : null;
  }

  private cacheGet(key: string): LiveSnapshot | null {
    const hit = this.cache.get(key);
    if (!hit) return null;
    this.cache.delete(key);
    this.cache.set(key, hit);
    return hit;
  }

  private remember(key: string, snap: LiveSnapshot): void {
    const prev = this.cache.get(key);
    if (prev && prev.depth > snap.depth) return;
    this.cache.delete(key);
    this.cache.set(key, { ...snap, cached: false });
    while (this.cache.size > this.deps.cacheSize) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private armIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.current) return;
      try { this.engine?.quit(); } catch {  }
      this.engine = null;
    }, this.deps.idleMs);
    this.idleTimer.unref?.();
  }

  busy(): string | false {
    if (this.current || this.deps.now() - this.lastEnd < this.deps.graceMs) return 'The live engine is analysing a position.';
    return false;
  }

  stats(): LiveStats {
    return { searching: !!this.current, engine: !!this.engine && !this.engine.dead, cache: this.cache.size, ...this.counts };
  }

  stop(): void {
    if (this.current) this.cancel(this.current);
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    try { this.engine?.quit(); } catch {  }
    this.engine = null;
  }
}

function safe(fn: () => void): void {
  try { fn(); } catch {  }
}

let service: LiveAnalysis | null = null;

export function liveAnalysis(): LiveAnalysis {
  return (service ??= new LiveAnalysis());
}
