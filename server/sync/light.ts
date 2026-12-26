import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { db, getMeta, setMeta } from '../db/index';
import { analyzeGame } from '../analysis/analyzer';
import { analysesInFlight, analysisInFlight, runAnalysis, type RunControl } from '../analysis/inflight';
import { absorbNewMistakes } from '../model/index';
import { playerName } from '../../shared/identity';
import { starterFast, starterLeft } from './history';
import { slot } from '../engine/slot';
import { batteryState, parseJson, pidAlive, readRecording, userIdleMs, type RecordingInfo } from '../engine/machine';
import { effectiveSyncMode, getConfig, lightSyncKilled, onConfigChange, type SyncConfig } from '../config';
import { fetchArchives, legacyLoopStarted, type ArchiveFetch } from './index';
import type { LookFor } from './late';

const MIN = 60_000;
const HOUR = 60 * MIN;

export const BOOT_DELAY_MS = 60_000;

export const REFRESH_THROTTLE_MS = 15 * MIN;

export const OPEN_THROTTLE_MS = 20_000;

export const CHECK_WATCHING_MS = MIN;
export const CHECK_IN_USE_MS = 10 * MIN;

export const IDLE_AFTER_MS = 30 * MIN;
export const RATE_LIMIT_PAUSE_MS = 15 * MIN;

const PAGE_OPEN_MS = 150_000;

const TICK_MS = MIN;

export const FRESH_PER_ROUND = 5;
export const FRESH_GAME_MS = 72 * HOUR;

export const LOW_BATTERY_PERCENT = 10;

export interface CheckState {
  now: number;

  idleMs: number;

  pageAt: number | null;
  visiblePageAt: number | null;

  newGameAt: number | null;

  failures: number;
}

export function checkEvery(s: CheckState): number | null {
  const within = (at: number | null, ms: number) => at !== null && s.now - at < ms;
  if (s.idleMs >= IDLE_AFTER_MS && !within(s.visiblePageAt, PAGE_OPEN_MS)) return null;
  const every = within(s.pageAt, PAGE_OPEN_MS) || within(s.newGameAt, HOUR) ? CHECK_WATCHING_MS : CHECK_IN_USE_MS;
  return s.failures ? Math.max(every, Math.min(RATE_LIMIT_PAUSE_MS, MIN * 2 ** s.failures)) : every;
}
export const RECENT_LOSS_MS = 72 * HOUR;
export const RECENT_GAME_MS = 7 * 24 * HOUR;

const WAKE_DELAY_MS = 2_000;

const MIN_PLIES = 12;
const MAX_ATTEMPTS = 3;
const PRIORITIZED_CAP = 20;
const LAST_FETCH_OK_KEY = 'light_last_fetch_ok';
const LAST_FETCH_ATTEMPT_KEY = 'light_last_fetch_attempt';

export { pidAlive, readRecording, recordingFlagPath, type RecordingInfo } from '../engine/machine';

export interface LockHolder { pid: number; who: string }

export function machineLockPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.MACHINE_LOCK_PATH || path.join(os.tmpdir(), 'chesslab-machine.lock');
}

function processStartedAt(pid: number): string {
  try {
    return execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function tidyName(raw: unknown, fallback: string): string {
  const s = String(raw ?? '').replace(/[^A-Za-z0-9 _.:-]/g, '').trim().slice(0, 40);
  return s || fallback;
}

export interface LockProbe {
  isAlive?: (pid: number) => boolean;
  startedAt?: (pid: number) => string;
}

export function readMachineLock(lockPath: string = machineLockPath(), probe: LockProbe = {}): LockHolder | null {
  const isAlive = probe.isAlive ?? pidAlive;
  const startedAt = probe.startedAt ?? processStartedAt;
  let text: string;
  try { text = fs.readFileSync(lockPath, 'utf8').trim(); } catch { return null; }
  const pid = /^\d+$/.test(text) ? Number(text) : 0;
  if (!pid || pid === process.pid || !isAlive(pid)) return null;
  const info = parseJson<{ pid?: unknown; who?: unknown; started?: unknown }>(() => fs.readFileSync(`${lockPath}.info`, 'utf8'));
  const mine = info !== null && Number(info.pid) === pid;
  if (mine && info?.started) {
    const started = startedAt(pid);
    if (started && started !== String(info.started)) return null;
  }
  return { pid, who: tidyName(mine ? info?.who : '', 'another job') };
}

export interface QueuedGame {
  id: string;
  pgn: string;
  color: 'white' | 'black';
  time_class: string;
  result: string;

  end_time: number;

  tier: 1 | 2 | 3;
}

const QUEUE_WHERE = `analyzed = 0 AND time_class IN ('rapid','blitz') AND ply_count >= ${MIN_PLIES}
      AND COALESCE(analyze_attempts, 0) < ${MAX_ATTEMPTS}`;

export function analysisQueue(nowMs: number, limit: number): QueuedGame[] {
  const lossSince = Math.floor((nowMs - RECENT_LOSS_MS) / 1000);
  const recentSince = Math.floor((nowMs - RECENT_GAME_MS) / 1000);
  return db.prepare(`
    SELECT id, pgn, color, time_class, result, end_time,
           CASE WHEN result = 'loss' AND end_time >= @lossSince THEN 1
                WHEN end_time >= @recentSince THEN 2
                ELSE 3 END AS tier
      FROM games
     WHERE ${QUEUE_WHERE}
     ORDER BY tier ASC, end_time DESC
     LIMIT @limit
  `).all({ lossSince, recentSince, limit: Math.max(0, Math.floor(limit)) }) as QueuedGame[];
}

export function freshQueue(nowMs: number, limit: number): Array<Pick<QueuedGame, 'id' | 'pgn' | 'color'>> {

  if (starterLeft() > 0) {
    return db.prepare(`
      SELECT id, pgn, color FROM games
       WHERE ${QUEUE_WHERE} AND kind IN ('rated', 'friend')
       ORDER BY end_time DESC LIMIT ?
    `).all(limit) as Array<Pick<QueuedGame, 'id' | 'pgn' | 'color'>>;
  }
  return db.prepare(`
    SELECT id, pgn, color FROM games
     WHERE analyzed = 0 AND kind IN ('rated', 'friend') AND time_class IN ('rapid', 'blitz', 'bullet')
       AND ply_count >= ${MIN_PLIES} AND COALESCE(analyze_attempts, 0) < ${MAX_ATTEMPTS} AND end_time >= ?
     ORDER BY end_time DESC LIMIT ?
  `).all(Math.floor((nowMs - FRESH_GAME_MS) / 1000), limit) as Array<Pick<QueuedGame, 'id' | 'pgn' | 'color'>>;
}

export function queueCounts(nowMs: number): { queued: number; recent: number } {
  const recentSince = Math.floor((nowMs - RECENT_GAME_MS) / 1000);
  const row = db.prepare(`
    SELECT COUNT(*) queued, COALESCE(SUM(CASE WHEN end_time >= ? THEN 1 ELSE 0 END), 0) recent
      FROM games WHERE ${QUEUE_WHERE}
  `).get(recentSince) as { queued: number; recent: number };
  return { queued: Number(row.queued), recent: Number(row.recent) };
}

export type BusyPredicate = () => boolean | string | null | undefined;

export interface BusyOptions {

  holds?: 'all' | 'unasked';
}
export interface GateOptions {

  urgent?: boolean;

  fresh?: boolean;
}
export interface AnalysedEvent { gameId: string; mistakes: number }
export type AnalysedListener = (event: AnalysedEvent) => void | Promise<void>;
export type FetchTrigger = 'boot' | 'timer' | 'manual' | 'refresh';

export interface LightDeps {
  now: () => number;

  config: () => SyncConfig;

  mode: () => 'light' | 'off';

  killed: () => boolean;

  legacy: () => boolean;

  fetch: (now: Date, look: LookFor) => Promise<ArchiveFetch>;

  analyze: (game: { id: string; pgn: string; color: 'white' | 'black' }, ctl?: Partial<RunControl>) => Promise<number>;

  absorb: () => number;
  load1: () => number;

  cores?: () => number;
  machineLock: () => LockHolder | null;
  recording: () => RecordingInfo | null;

  idleMs?: () => Promise<number>;

  battery?: () => { percent: number; charging: boolean } | null;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;

  onConfigChange: (cb: () => void) => () => void;
  log: (msg: string) => void;
  bootDelayMs: number;
}

export interface LightStatus {

  mode: 'light' | 'off' | 'legacy';

  forcedOff: boolean;
  started: boolean;
  fetching: boolean;
  analysing: boolean;

  lastFetchTs: number | null;
  lastFetchAttemptTs: number | null;
  lastFetchError: string | null;

  lastFetchNew: number;

  catchingUp: boolean;
  nextFetchAt: number | null;
  nextCycleAt: number | null;

  lastCycleTs: number | null;

  lastAnalysed: number;

  analysedTotal: number;
  currentGameId: string | null;

  lastSkipReason: string | null;
  lastSkipTs: number | null;
  queuedAnalysis: number;

  recentQueued: number;
  prioritized: string[];
}

export interface SyncNowResult {
  started: boolean;
  alreadyRunning: boolean;

  reason: string | null;
}

export class LightSync {
  private started = false;
  private fetchTimer: unknown = null;
  private cycleTimer: unknown = null;
  private nextFetchAt: number | null = null;
  private nextCycleAt: number | null = null;
  private fetching: Promise<ArchiveFetch> | null = null;

  private next: 'manual' | 'refresh' | null = null;
  private lastLookTs: number | null = null;
  private cycling: Promise<number> | null = null;
  private checking: Promise<void> | null = null;
  private lastFetchOkTs: number | null = null;
  private lastFetchAttemptTs: number | null = null;
  private lastFetchError: string | null = null;
  private lastFetchNew = 0;
  private catchingUp = false;
  private failures = 0;
  private limitedUntil = 0;
  private newGameAt: number | null = null;
  private pageAt: number | null = null;
  private visiblePageAt: number | null = null;
  private lastCycleTs: number | null = null;
  private lastFullCycleTs: number | null = null;
  private lastAnalysed = 0;
  private analysedTotal = 0;
  private currentGameId: string | null = null;
  private lastSkipReason: string | null = null;
  private lastSkipTs: number | null = null;
  private loggedSkip: string | null = null;
  private prioritized: string[] = [];
  private readonly busy = new Set<{ fn: BusyPredicate; holds: NonNullable<BusyOptions['holds']> }>();
  private readonly listeners = new Set<AnalysedListener>();
  private offConfig: (() => void) | null = null;

  constructor(private readonly deps: LightDeps) {}

  start(): void {
    if (this.started) return;
    if (this.deps.killed()) {
      this.deps.log('off: CHESSLAB_LIGHTSYNC=0 (nothing is fetched, nothing is analysed)');
      return;
    }
    if (this.deps.legacy()) {
      this.deps.log('standing down: the legacy full loop runs in this process');
      return;
    }
    this.started = true;
    this.restoreFetchStamps();
    this.offConfig = this.deps.onConfigChange(() => this.reconfigure());
    if (this.deps.mode() !== 'light') {
      this.deps.log('sync mode is off in the settings: nothing is scheduled (Sync now still works)');
      return;
    }
    const delay = this.bootFetchDelay();
    this.armFetch(delay);
    const cfg = this.deps.config();
    this.deps.log(`armed: first fetch in ${Math.round(delay / 1000)} s, then every minute while a page is open, every ${CHECK_IN_USE_MS / MIN} min while the Mac is in use; up to ${cfg.maxPerCycle} game(s) per cycle, every ${cfg.cycleMin} min while recent games wait, else every ${cfg.idleCycleMin} min`);
  }

  stop(): void {
    this.started = false;
    this.offConfig?.();
    this.offConfig = null;
    this.clearFetchTimer();
    this.clearCycleTimer();
  }

  reconfigure(): void {
    if (!this.started) return;
    if (this.deps.mode() !== 'light') {
      this.clearFetchTimer();
      this.clearCycleTimer();
      this.deps.log('sync switched off in the settings');
      return;
    }
    if (this.nextFetchAt === null && !this.fetching) this.armFetch(this.bootFetchDelay());
    if (!this.cycling) this.armCycle(this.cycleWait());
  }

  fetchNow(trigger: FetchTrigger = 'manual'): Promise<ArchiveFetch> {
    if (this.deps.killed()) {
      return Promise.resolve({ ok: false, months: [], fresh: [], error: 'sync is switched off (CHESSLAB_LIGHTSYNC=0)', truncated: false, gapFrom: null });
    }
    if (this.fetching) return this.fetching;
    this.clearFetchTimer();
    const run = (async (): Promise<ArchiveFetch> => {
      const at = this.deps.now();
      this.lastFetchAttemptTs = at;
      if (trigger !== 'timer') this.lastLookTs = at;
      this.persist(LAST_FETCH_ATTEMPT_KEY, at);
      let result: ArchiveFetch;
      try {
        result = await this.deps.fetch(new Date(at), trigger === 'manual' ? 'asked' : trigger === 'timer' ? 'timer' : 'open');
      } catch (err) {
        result = { ok: false, months: [], fresh: [], error: (err as Error)?.message || String(err), truncated: false, gapFrom: null };
      }
      this.lastFetchNew = result.fresh.length;
      this.lastFetchError = result.ok ? null : (result.error ?? 'the fetch failed');
      this.catchingUp = result.ok && result.truncated;
      this.failures = result.ok ? 0 : this.failures + 1;
      if (result.rateLimited) this.limitedUntil = this.deps.now() + RATE_LIMIT_PAUSE_MS;
      if (result.fresh.length) this.newGameAt = this.deps.now();
      if (result.ok) {
        this.lastFetchOkTs = this.deps.now();
        this.persist(LAST_FETCH_OK_KEY, this.lastFetchOkTs);
      }

      if (!result.ok || result.fresh.length || result.truncated || trigger === 'boot' || trigger === 'manual') this.deps.log(result.ok
        ? `fetch (${trigger}): ${result.months.join(', ') || 'no month'}: ${result.fresh.length} new game(s)${result.truncated ? ', more months to go' : ''}`
        : `fetch (${trigger}) failed: ${this.lastFetchError}. Analysis is not affected.`);
      return result;
    })();
    this.fetching = run;
    void run.finally(() => {
      this.fetching = null;
      this.afterFetch();
    });
    return run;
  }

  pageOpen(visible: boolean): void {
    this.pageAt = this.deps.now();
    if (visible) this.visiblePageAt = this.pageAt;

    if (this.fetchTimer !== null && this.nextFetchAt !== null && this.nextFetchAt > this.pageAt + CHECK_WATCHING_MS) {
      this.clearFetchTimer();
      this.armCheck();
    }
  }

  maybeRefresh(): boolean {
    if (!this.started || this.deps.killed() || this.deps.mode() !== 'light') return false;
    if (this.next || this.deps.now() < this.limitedUntil) return false;
    if (this.lastLookTs !== null && this.deps.now() - this.lastLookTs < OPEN_THROTTLE_MS) return false;
    if (this.fetching) this.follow('refresh');
    else void this.fetchNow('refresh');
    return true;
  }

  syncNow(): SyncNowResult {
    if (this.deps.killed()) return { started: false, alreadyRunning: false, reason: 'Sync is switched off for this server (CHESSLAB_LIGHTSYNC=0).' };
    if (this.deps.legacy()) return { started: false, alreadyRunning: false, reason: 'The legacy sync loop owns sync in this process.' };
    const alreadyRunning = this.fetching !== null;
    if (alreadyRunning) this.follow('manual');
    else void this.fetchNow('manual');
    return { started: !alreadyRunning, alreadyRunning, reason: null };
  }

  private follow(trigger: 'manual' | 'refresh'): void {
    const waiting = this.next !== null;
    if (this.next !== 'manual') this.next = trigger;
    if (!waiting) void this.fetching!.finally(() => { const t = this.next ?? trigger; this.next = null; void this.fetchNow(t); });
  }

  private afterFetch(): void {
    const scheduled = this.started && this.deps.mode() === 'light';
    if (scheduled) {

      if (this.catchingUp) this.armFetch(this.deps.bootDelayMs);
      else this.armCheck();
    }

    if (!this.deps.killed() && !this.deps.legacy()) this.wakeCycle();
  }

  private armCheck(): void {
    const run = this.checkDue().finally(() => { if (this.checking === run) this.checking = null; });
    this.checking = run;
  }

  private async checkDue(): Promise<void> {
    let idleMs = 0;
    try { idleMs = (await this.deps.idleMs?.()) ?? 0; } catch {  }

    if (!this.started || this.deps.mode() !== 'light' || this.fetching || this.fetchTimer !== null) return;
    const now = this.deps.now();
    const every = checkEvery({ now, idleMs, pageAt: this.pageAt, visiblePageAt: this.visiblePageAt, newGameAt: this.newGameAt, failures: this.failures });
    const due = every === null ? null : Math.max(this.limitedUntil, (this.lastFetchAttemptTs ?? 0) + every);
    if (due !== null && due <= now) { void this.fetchNow('timer'); return; }
    this.armFetch(Math.min(TICK_MS, due === null ? TICK_MS : due - now), true);
    this.nextFetchAt = due;
  }

  private bootFetchDelay(): number {
    const sinceAttempt = this.lastFetchAttemptTs === null ? Infinity : this.deps.now() - this.lastFetchAttemptTs;
    if (sinceAttempt >= 0 && sinceAttempt < REFRESH_THROTTLE_MS) {
      return Math.max(this.deps.bootDelayMs, REFRESH_THROTTLE_MS - sinceAttempt);
    }
    return this.deps.bootDelayMs;
  }

  prioritize(gameId: string): void {
    const id = String(gameId ?? '').trim();
    if (!id) return;
    this.prioritized = [id, ...this.prioritized.filter((x) => x !== id)].slice(0, PRIORITIZED_CAP);
    if (this.deps.killed() || this.deps.legacy()) return;
    if (!this.cycling) this.armCycle(WAKE_DELAY_MS);
  }

  registerBusy(fn: BusyPredicate, opts: BusyOptions = {}): () => void {
    const entry: { fn: BusyPredicate; holds: 'all' | 'unasked' } = { fn, holds: opts.holds ?? 'all' };
    this.busy.add(entry);
    return () => { this.busy.delete(entry); };
  }

  onAnalysed(cb: AnalysedListener): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  gate(opts: GateOptions = {}, cfg: SyncConfig = this.deps.config()): string | null {
    const load = this.deps.load1();
    const limit = opts.urgent ? Math.max(cfg.maxLoad1, this.cores()) : cfg.maxLoad1;
    if (!opts.fresh && Number.isFinite(load) && load >= limit) return `Load ${load.toFixed(1)} is at or above the limit of ${limit}.`;
    const lock = opts.urgent || opts.fresh ? null : this.deps.machineLock();
    if (lock) return `The machine lock is held by ${lock.who} (pid ${lock.pid}).`;
    const rec = this.deps.recording();
    if (rec) return 'a recording is running.';
    const power = opts.urgent || cfg.batteryPause === false ? null : this.deps.battery?.() ?? null;
    if (power && !power.charging && power.percent < LOW_BATTERY_PERCENT) return `The battery is at ${power.percent}% and not charging.`;
    for (const { fn, holds } of this.busy) {
      if ((opts.urgent || opts.fresh) && holds === 'unasked') continue;
      let verdict: ReturnType<BusyPredicate>;
      try { verdict = fn(); } catch { verdict = false; }
      if (verdict) return typeof verdict === 'string' ? verdict : 'Another engine job is running.';
    }
    return null;
  }

  private cores(): number {
    let n = NaN;
    try { n = Number(this.deps.cores ? this.deps.cores() : os.cpus().length); } catch {  }
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  cycle(): Promise<number> {
    if (this.cycling) return this.cycling;
    if (this.deps.killed() || this.deps.legacy()) return Promise.resolve(0);
    this.clearCycleTimer();
    const run = this.runCycle().catch((err) => {
      this.deps.log(`cycle failed: ${(err as Error)?.message || String(err)}`);
      return 0;
    });
    this.cycling = run;
    void run.finally(() => {
      this.cycling = null;

      if (this.started && this.deps.mode() === 'light') this.armCycle(this.cycleWait());
    });
    return run;
  }

  private async runCycle(): Promise<number> {
    const cfg = this.deps.config();
    const startedAt = this.deps.now();

    const full = this.lastFullCycleTs === null || startedAt - this.lastFullCycleTs >= this.cadenceMs(cfg) - 1000;
    this.lastCycleTs = startedAt;
    if (full) this.lastFullCycleTs = startedAt;
    this.lastAnalysed = 0;
    let attempts = 0, fresh = 0;
    let skip: string | null = null;
    const tried = new Set<string>();
    for (;;) {

      const isNew = cfg.analyse !== false && fresh < Math.max(FRESH_PER_ROUND, starterLeft()) ? this.pickFresh(tried) : null;
      const game = isNew ?? (attempts < cfg.maxPerCycle ? this.pick(tried, full && cfg.analyse !== false, cfg.maxPerCycle) : null);
      if (!game) break;
      skip = this.gate({ fresh: isNew !== null }, cfg);
      if (skip) break;
      tried.add(game.id);
      this.prioritized = this.prioritized.filter((id) => id !== game.id);
      if (isNew) fresh++; else attempts++;
      await this.analyseOne(game);
    }
    if (skip) {
      this.lastSkipReason = skip;
      this.lastSkipTs = this.deps.now();
      if (skip !== this.loggedSkip) this.deps.log(`standing aside: ${skip}`);
      this.loggedSkip = skip;
    } else if (attempts + fresh > 0 || full) {

      this.lastSkipReason = null;
      this.lastSkipTs = null;
      this.loggedSkip = null;
    }
    if (this.lastAnalysed) this.deps.log(`cycle done: ${this.lastAnalysed} game(s) analysed${skip ? ', then stood aside' : ''}`);
    return this.lastAnalysed;
  }

  private pickFresh(tried: Set<string>): Pick<QueuedGame, 'id' | 'pgn' | 'color'> | null {
    return freshQueue(this.deps.now(), tried.size + analysesInFlight().length + 1)
      .find((g) => !tried.has(g.id) && !analysisInFlight(g.id)) ?? null;
  }
  private freshWaiting(): boolean {
    if (this.deps.config().analyse === false) return false;
    try { return freshQueue(this.deps.now(), 1).length > 0; } catch { return false; }
  }

  private pick(tried: Set<string>, full: boolean, maxPerCycle: number): Pick<QueuedGame, 'id' | 'pgn' | 'color'> | null {
    for (const id of [...this.prioritized]) {
      if (tried.has(id) || analysisInFlight(id)) continue;
      const row = db.prepare(
        `SELECT id, pgn, color FROM games WHERE id = ? AND analyzed = 0 AND COALESCE(analyze_attempts, 0) < ${MAX_ATTEMPTS}`,
      ).get(id) as Pick<QueuedGame, 'id' | 'pgn' | 'color'> | undefined;
      if (row) return row;
      this.prioritized = this.prioritized.filter((x) => x !== id);
    }
    if (!full) return null;

    for (const g of analysisQueue(this.deps.now(), tried.size + analysesInFlight().length + maxPerCycle + 1)) {
      if (!tried.has(g.id) && !analysisInFlight(g.id)) return g;
    }
    return null;
  }

  private async analyseOne(game: Pick<QueuedGame, 'id' | 'pgn' | 'color'>): Promise<void> {

    const row = db.prepare('SELECT analyzed FROM games WHERE id = ?').get(game.id) as { analyzed: number } | undefined;
    if (!row || row.analyzed === 1 || analysisInFlight(game.id)) return;

    db.prepare('UPDATE games SET analyze_attempts = COALESCE(analyze_attempts, 0) + 1 WHERE id = ?').run(game.id);
    this.currentGameId = game.id;
    try {

      const run = runAnalysis(game.id, (ctl) => slot.background(() => this.deps.analyze({ id: game.id, pgn: game.pgn, color: game.color }, ctl)));
      const mistakes = await run.job;
      this.lastAnalysed++;
      this.analysedTotal++;
      try { this.deps.absorb(); } catch (err) { this.deps.log(`absorb failed: ${(err as Error).message}`); }
      this.deps.log(`analysed ${game.id}: ${mistakes} mistake(s)`);
      for (const cb of [...this.listeners]) {
        try {
          const r = cb({ gameId: game.id, mistakes });
          if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch((err) => this.deps.log(`an analysed listener failed: ${(err as Error)?.message || String(err)}`));
        } catch (err) {
          this.deps.log(`an analysed listener failed: ${(err as Error)?.message || String(err)}`);
        }
      }
    } catch (err) {
      this.deps.log(`analysis failed for ${game.id}: ${(err as Error)?.message || String(err)}`);
    } finally {
      this.currentGameId = null;
    }
  }

  private cadenceMs(cfg: SyncConfig = this.deps.config()): number {
    let recent = 0;
    try { recent = queueCounts(this.deps.now()).recent; } catch { recent = 0; }
    return (recent > 0 ? cfg.cycleMin : cfg.idleCycleMin) * MIN;
  }

  private cycleWait(): number {
    if (this.lastFullCycleTs === null) return WAKE_DELAY_MS;
    const ordinary = Math.max(WAKE_DELAY_MS, this.lastFullCycleTs + this.cadenceMs() - this.deps.now());
    if (!this.freshWaiting()) return ordinary;
    return Math.min(ordinary, starterLeft() > 0 ? 5_000 : TICK_MS);
  }

  newGamesIn(): void {
    if (this.started && this.deps.mode() === 'light' && !this.deps.killed()) this.wakeCycle();
  }

  private wakeCycle(): void {
    if (this.cycling) return;
    const wait = this.freshWaiting() ? 0 : this.cycleWait();
    const at = this.deps.now() + wait;
    if (this.nextCycleAt !== null && this.nextCycleAt <= at) return;
    this.armCycle(wait);
  }

  private armFetch(ms: number, check = false): void {
    this.clearFetchTimer();
    const wait = Math.max(0, ms);
    this.nextFetchAt = this.deps.now() + wait;
    this.fetchTimer = this.deps.setTimer(() => {
      this.fetchTimer = null;
      this.nextFetchAt = null;
      if (check) this.armCheck();
      else void this.fetchNow(this.lastFetchAttemptTs === null ? 'boot' : 'timer');
    }, wait);
  }

  private armCycle(ms: number): void {
    this.clearCycleTimer();
    const wait = Math.max(0, ms);
    this.nextCycleAt = this.deps.now() + wait;
    this.cycleTimer = this.deps.setTimer(() => {
      this.cycleTimer = null;
      this.nextCycleAt = null;
      void this.cycle();
    }, wait);
  }

  private clearFetchTimer(): void {
    if (this.fetchTimer !== null) this.deps.clearTimer(this.fetchTimer);
    this.fetchTimer = null;
    this.nextFetchAt = null;
  }

  private clearCycleTimer(): void {
    if (this.cycleTimer !== null) this.deps.clearTimer(this.cycleTimer);
    this.cycleTimer = null;
    this.nextCycleAt = null;
  }

  async whenIdle(): Promise<void> {
    while (this.fetching || this.cycling || this.checking) {
      await Promise.allSettled([this.fetching, this.cycling, this.checking]);
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  private persist(key: string, ts: number): void {
    try { setMeta(key, String(ts)); } catch {  }
  }

  private restoreFetchStamps(): void {
    const read = (key: string): number | null => {
      try {
        const n = Number(getMeta(key));
        return Number.isFinite(n) && n > 0 ? n : null;
      } catch {
        return null;
      }
    };
    this.lastFetchOkTs ??= read(LAST_FETCH_OK_KEY);
    this.lastFetchAttemptTs ??= read(LAST_FETCH_ATTEMPT_KEY);
  }

  status(): LightStatus {
    if (this.lastFetchOkTs === null) this.restoreFetchStamps();
    let counts = { queued: 0, recent: 0 };
    try { counts = queueCounts(this.deps.now()); } catch {  }
    const killed = this.deps.killed();
    return {
      mode: killed ? 'off' : this.deps.legacy() ? 'legacy' : this.deps.mode(),
      forcedOff: killed,
      started: this.started,
      fetching: this.fetching !== null,
      analysing: this.cycling !== null,
      lastFetchTs: this.lastFetchOkTs,
      lastFetchAttemptTs: this.lastFetchAttemptTs,
      lastFetchError: this.lastFetchError,
      lastFetchNew: this.lastFetchNew,
      catchingUp: this.catchingUp,
      nextFetchAt: this.nextFetchAt,
      nextCycleAt: this.nextCycleAt,
      lastCycleTs: this.lastCycleTs,
      lastAnalysed: this.lastAnalysed,
      analysedTotal: this.analysedTotal,
      currentGameId: this.currentGameId,
      lastSkipReason: this.lastSkipReason,
      lastSkipTs: this.lastSkipTs,
      queuedAnalysis: counts.queued,
      recentQueued: counts.recent,
      prioritized: [...this.prioritized],
    };
  }
}

function bootDelayFromEnv(): number {
  const raw = process.env.CHESSLAB_LIGHTSYNC_BOOT_DELAY_MS;
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : BOOT_DELAY_MS;
}

export function defaultLightDeps(): LightDeps {
  return {
    now: () => Date.now(),
    config: () => getConfig().sync,
    mode: () => effectiveSyncMode(),
    killed: () => lightSyncKilled(),
    legacy: () => legacyLoopStarted(),

    fetch: (now, look) => (playerName() ? fetchArchives({ now, look }) : Promise.resolve({ ok: true, months: [], fresh: [], error: null, truncated: false, gapFrom: null })),
    analyze: (game, ctl) => analyzeGame(game, { priority: 'background', onProgress: ctl?.onProgress, onStage: ctl?.onStage, urgent: () => starterFast() || (ctl?.urgent?.() ?? false), wanted: ctl?.wanted }),
    absorb: () => absorbNewMistakes(),
    load1: () => os.loadavg()[0],
    cores: () => os.cpus().length,
    machineLock: () => readMachineLock(),
    recording: () => readRecording(),
    idleMs: () => userIdleMs(),
    battery: () => batteryState(),
    setTimer: (fn, ms) => {
      const t = setTimeout(fn, ms);
      t.unref?.();
      return t;
    },
    clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
    onConfigChange: (cb) => onConfigChange(() => cb()),
    log: (msg) => console.log(`[lightsync] ${msg}`),
    bootDelayMs: bootDelayFromEnv(),
  };
}

export const lightSync = new LightSync(defaultLightDeps());

export function start(): void { lightSync.start(); }
export function stop(): void { lightSync.stop(); }

export function status(): LightStatus { return lightSync.status(); }

export function prioritize(gameId: string): void { lightSync.prioritize(gameId); }

export function gate(opts?: GateOptions): string | null { return lightSync.gate(opts); }

export function registerBusy(fn: BusyPredicate, opts?: BusyOptions): () => void { return lightSync.registerBusy(fn, opts); }

export function onAnalysed(cb: AnalysedListener): () => void { return lightSync.onAnalysed(cb); }

export function pageOpen(visible: boolean): void { lightSync.pageOpen(visible); }

export function maybeRefresh(): boolean { return lightSync.maybeRefresh(); }

export function syncNow(): SyncNowResult { return lightSync.syncNow(); }
