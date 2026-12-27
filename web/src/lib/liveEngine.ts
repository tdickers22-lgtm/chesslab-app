import type { LiveStatus } from './useLiveEngine';
import type { SSEEvent } from './sse';
import type { LiveSnapshot } from '../../../server/engine/live';
import type { BoardLine, TerminalKind } from '../../../server/engine/display';
import { expectedScore } from '../../../shared/winprob';
import { TB_BAND_MIN, decodeStored } from '../../../shared/score';

export type { LiveSnapshot, BoardLine, TerminalKind };

export const LIVE_DEPTH = 22;
export const LIVE_MULTIPV = 3;

export const linesAsked = (shown: number): number => Math.max(LIVE_MULTIPV, shown);

export const LIVE_DEBOUNCE_MS = 120;
export const debounceFor = (sinceLastMs: number): number => (sinceLastMs < LIVE_DEBOUNCE_MS ? LIVE_DEBOUNCE_MS : 0);

export const WARM_EVERY_MS = 4 * 60_000;
export const LIVE_CACHE_LIMIT = 1500;

export const STORED_DEPTH_CLASS = 18;

export type LiveEvent =
  | { type: 'info' | 'done'; snap: LiveSnapshot }
  | { type: 'preempted' }
  | { type: 'error'; message: string };

function isSnap(x: unknown): x is LiveSnapshot {
  const s = x as LiveSnapshot;
  return !!s && typeof s === 'object' && typeof s.fen === 'string' && typeof s.depth === 'number' && Array.isArray(s.lines);
}

export function parseLiveEvent(e: SSEEvent): LiveEvent | null {
  let data: unknown = null;
  try { data = e.data ? JSON.parse(e.data) : null; } catch { data = null; }
  switch (e.event) {
    case 'info':
    case 'done':
      return isSnap(data) ? { type: e.event, snap: data } : null;
    case 'preempted':
      return { type: 'preempted' };
    case 'error': {
      const m = (data as { message?: unknown } | null)?.message;
      return { type: 'error', message: typeof m === 'string' && m ? m : 'The engine failed.' };
    }
    default:
      return null;
  }
}

export function liveKey(fen: string): string {
  const f = fen.trim().split(/\s+/);
  return [f[0], f[1] ?? 'w', f[2] ?? '-', f[3] ?? '-', f[4] ?? '0'].join(' ');
}

export function liveUrl(fen: string, opts: { multipv?: number; depth?: number } = {}): string {
  const q = new URLSearchParams({ fen, multipv: String(opts.multipv ?? LIVE_MULTIPV), depth: String(opts.depth ?? LIVE_DEPTH) });
  return `/api/analysis/live?${q.toString()}`;
}

export interface CacheEntry {
  snap: LiveSnapshot;

  final: boolean;

  target: number;
}

export function replaces(prev: LiveSnapshot | null | undefined, next: LiveSnapshot): boolean {
  if (!prev) return true;
  if (next.terminal) return true;
  if (next.depth !== prev.depth) return next.depth > prev.depth;

  return next.lines.length >= prev.lines.length;
}

export class LiveCache {
  private map = new Map<string, CacheEntry>();
  constructor(private limit = LIVE_CACHE_LIMIT) {}

  private key(fen: string, multipv: number) { return `${liveKey(fen)}|${multipv}`; }

  get(fen: string, multipv = LIVE_MULTIPV): CacheEntry | undefined {
    const k = this.key(fen, multipv);
    const e = this.map.get(k);
    if (e) { this.map.delete(k); this.map.set(k, e); }
    return e;
  }

  put(fen: string, multipv: number, snap: LiveSnapshot, opts: { final?: boolean; target?: number } = {}): boolean {
    const k = this.key(fen, multipv);
    const prev = this.map.get(k);
    const take = replaces(prev?.snap, snap);
    const final = !!opts.final || !!prev?.final;
    const target = Math.max(prev?.final ? prev.target : 0, opts.final ? opts.target ?? 0 : 0);
    const entry: CacheEntry = { snap: take ? snap : prev!.snap, final, target };
    this.map.delete(k);
    this.map.set(k, entry);
    while (this.map.size > this.limit) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
    return take;
  }

  complete(fen: string, multipv: number, target: number): boolean {
    const e = this.map.get(this.key(fen, multipv));
    if (!e) return false;
    return !!e.snap.terminal || e.snap.depth >= target || (e.final && e.target >= target);
  }

  depthOf(fen: string, multipv: number): number {
    const e = this.map.get(this.key(fen, multipv));
    if (!e) return 0;
    return e.snap.terminal ? Number.POSITIVE_INFINITY : e.snap.depth;
  }

  get size() { return this.map.size; }
  clear() { this.map.clear(); }
}

export const liveCache = new LiveCache();

export function snapFor(held: LiveSnapshot | null, fen: string | null, cache: LiveCache, multipv = LIVE_MULTIPV): LiveSnapshot | null {
  if (!fen) return null;
  if (held && liveKey(held.fen) === liveKey(fen)) return held;
  return cache.get(fen, multipv)?.snap ?? null;
}

export interface SearchStep {
  fen: string;
  depth: number;
  role: 'primary' | 'prereq';
  until?: { depth: number; ms: number };
}

export const PREREQ_DEPTH = 16;

export const PRIMARY_FIRST_MS = 1500;
export const PREREQ_FIRST_MS = 2500;

export function planSearches(cache: LiveCache, fen: string, prereq: string | null, multipv: number, target: number, minDepth: number): SearchStep[] {
  const steps: SearchStep[] = [];
  const needPrereq = !!prereq && liveKey(prereq) !== liveKey(fen) && !cache.complete(prereq, multipv, minDepth);
  if (needPrereq) {
    steps.push({ fen, depth: target, role: 'primary', until: { depth: minDepth, ms: PRIMARY_FIRST_MS } });
    steps.push({ fen: prereq!, depth: PREREQ_DEPTH, role: 'prereq', until: { depth: minDepth, ms: PREREQ_FIRST_MS } });
  }
  steps.push({ fen, depth: target, role: 'primary' });
  if (needPrereq) steps.push({ fen: prereq!, depth: PREREQ_DEPTH, role: 'prereq' });
  return steps.filter((st) => !stepSatisfied(cache, st, multipv, minDepth));
}

export function stepSatisfied(cache: LiveCache, st: SearchStep, multipv: number, minDepth: number): boolean {
  if (st.role === 'prereq') return cache.complete(st.fen, multipv, minDepth);
  if (cache.complete(st.fen, multipv, st.depth)) return true;
  return !!st.until && cache.depthOf(st.fen, multipv) >= st.until.depth;
}

export interface BarReading {

  white: number;

  label: string;

  leader: 'w' | 'b' | null;
}

export function barReading(cpWhite: number | null, mate: number | null, terminal: TerminalKind | null = null): BarReading | null {
  if (terminal) {
    if (terminal === 'checkmate') {
      const whiteWins = (cpWhite ?? 0) > 0;
      return { white: whiteWins ? 1 : 0, label: whiteWins ? '1-0' : '0-1', leader: whiteWins ? 'w' : 'b' };
    }
    return { white: 0.5, label: '½', leader: null };
  }
  if (mate !== null && mate !== undefined && mate !== 0) {
    return { white: mate > 0 ? 1 : 0, label: `M${Math.abs(mate)}`, leader: mate > 0 ? 'w' : 'b' };
  }
  if (cpWhite === null || !Number.isFinite(cpWhite)) return null;

  if (Math.abs(cpWhite) >= TB_BAND_MIN) return cpWhite > 0 ? { white: 1, label: 'Win', leader: 'w' } : { white: 0, label: 'Win', leader: 'b' };
  const white = expectedScore(cpWhite);
  const r = Math.round(Math.abs(cpWhite) / 10) / 10;

  return { white, label: r.toFixed(1), leader: r === 0 ? null : cpWhite > 0 ? 'w' : 'b' };
}

export const BAR_MIN_DEPTH = 6;

export function liveBarReading(snap: Pick<LiveSnapshot, 'depth' | 'cpWhite' | 'mate' | 'terminal'> | null | undefined): BarReading | null {
  if (!snap) return null;
  if (snap.terminal) return barReading(snap.cpWhite, snap.mate, snap.terminal);
  if (!(snap.depth >= BAR_MIN_DEPTH)) return null;
  return barReading(snap.cpWhite, snap.mate, null);
}

export function liveSourceText(snap: LiveSnapshot | null, status: LiveStatus): string {
  if (status === 'off') return 'Engine off';
  if (snap?.terminal) return 'Game over';
  if (snap && snap.depth > 0) return Math.abs(snap.lines[0]?.cpWhite ?? snap.cpWhite ?? 0) >= TB_BAND_MIN ? 'Tablebase win' : 'Live engine';
  if (status === 'paused') return 'Engine paused';
  if (status === 'preempted') return 'The engine is on another board';
  return 'Engine starting';
}

export function storedReading(cp: number | null | undefined): BarReading | null {
  if (cp === null || cp === undefined || !Number.isFinite(cp)) return null;
  const s = decodeStored(cp);
  if (s.k === 'mate') {
    if (s.n === 0) return { white: s.sign > 0 ? 1 : 0, label: s.sign > 0 ? '1-0' : '0-1', leader: s.sign > 0 ? 'w' : 'b' };
    return barReading(null, s.sign * s.n);
  }
  if (s.k === 'tb') {
    if (s.wdl === 0) return { white: 0.5, label: '½', leader: null };
    const w = s.wdl > 0;
    return { white: w ? 1 : 0, label: 'Win', leader: w ? 'w' : 'b' };
  }
  return barReading(s.cp, null);
}
