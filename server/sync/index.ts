import { db, getMeta, setMeta } from '../db/index';
import { analyzeGame, ANALYZE_DEPTH } from '../analysis/analyzer';
import { absorbNewMistakes } from '../model/index';
import { markNetOk, markNetFail, isOffline } from '../net/reachability';
import { CLIENT_NAME as USER_AGENT } from '../net/client';
import { ingestRecords, type NewGame } from './ingest';
import { LateGames, type Copy, type LateIo, type LookFor } from './late';
import { playerName } from '../../shared/identity';

export function chesscomApiBase(): string {
  return (process.env.CHESSCOM_API_BASE || 'https://api.chess.com').trim().replace(/\/+$/, '');
}

function syncHost(): string {
  try { return new URL(chesscomApiBase()).host; } catch { return 'api.chess.com'; }
}

export function archiveUrl(year: number, month: number): string {
  return `${chesscomApiBase()}/pub/player/${encodeURIComponent(playerName().toLowerCase())}/games/${year}/${String(month).padStart(2, '0')}`;
}

export const SYNC_INTERVAL_MS = 20 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 30 * 1000;
const FETCH_TIMEOUT_MS = 20 * 1000;
const MAX_BACKOFF_MS = 2 * 60 * 60 * 1000;

export interface SyncStatus {
  lastCheck: string | null;
  running: boolean;
  lastNewGames: number;
  lastAnalyzed: number;
  lastError: string | null;
  nextRunAt: number | null;
  offline: boolean;
  consecutiveFailures: number;
  syncGapFrom: string | null;
}

const status: SyncStatus = {

  lastCheck: getMeta('last_sync_done') ?? getMeta('last_sync_check'),
  running: false,
  lastNewGames: 0,
  lastAnalyzed: 0,
  lastError: null,
  nextRunAt: null,
  offline: false,
  consecutiveFailures: 0,
  syncGapFrom: getMeta('sync_gap_from') || null,
};

export function getSyncStatus(): SyncStatus {
  return { ...status };
}

const log = (msg: string) => console.log(`[sync] ${msg}`);

let playerCheck: { name: string; at: number; exists: boolean } | null = null;
export async function playerExists(): Promise<boolean> {
  if (playerCheck && playerCheck.name === playerName() && Date.now() - playerCheck.at < 10 * 60_000) return playerCheck.exists;
  const res = await fetch(`${chesscomApiBase()}/pub/player/${encodeURIComponent(playerName().toLowerCase())}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status !== 404 && !res.ok) throw new Error(`HTTP ${res.status} checking the chess.com player ${playerName()}`);
  playerCheck = { name: playerName(), at: Date.now(), exists: res.status !== 404 };
  return playerCheck.exists;
}
export function resetPlayerCheck(): void { playerCheck = null; }

export class RateLimited extends Error {}

export const late = new LateGames();

const madeAt = (res: Response, now: number) => now - Math.max(0, Number(res.headers.get('age')) || 0) * 1000;

let answers = 0;
async function copyOf<T>(path: string, etag: string | null, read: (res: Response) => Promise<T>): Promise<Copy<T>> {
  const url = `${chesscomApiBase()}/pub/player/${encodeURIComponent(playerName().toLowerCase())}/${path}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, ...(etag ? { 'If-None-Match': etag } : {}) },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status === 429) throw new RateLimited(`rate limited (429) fetching ${url}`);
  if (!res.ok && res.status !== 304 && res.status !== 404) throw new Error(`HTTP ${res.status} fetching ${url}`);
  answers++;
  return { body: res.ok ? await read(res) : null, asOf: madeAt(res, Date.now()), etag: res.headers.get('etag') };
}
const FROM_CHESSCOM = "COALESCE(source, 'chesscom') = 'chesscom' AND time_class IN ('rapid', 'blitz', 'bullet')";
const newestStmt = db.prepare(`SELECT MAX(end_time) FROM games WHERE ${FROM_CHESSCOM}`).pluck();

const controlsStmt = db.prepare(`SELECT time_control FROM games
  WHERE ${FROM_CHESSCOM} AND (? IS NULL OR time_class = ?) AND end_time > ? AND time_control NOT LIKE '%/%'
  GROUP BY time_control ORDER BY MAX(end_time) = MAX(MAX(end_time)) OVER () DESC, COUNT(*) DESC LIMIT 2`).pluck();
const lateIo: LateIo = {
  stats: () => copyOf('stats', null, (r) => r.json()),
  monthPgn: (y, m, etag) => copyOf(`games/${y}/${String(m).padStart(2, '0')}/pgn`, etag, (r) => r.text()),
  ofControl: (control, etag) => copyOf(`games/live/${control.replace('+', '/')}${control.includes('+') ? '' : '/0'}`, etag, (r) => r.json()),
  newestStored: () => Number(newestStmt.get()) || 0,
  controls: (timeClass) => controlsStmt.all(timeClass, timeClass, lateIo.newestStored() - 60 * 86_400) as string[],
};

export function listState(now = Date.now()): { listAsOf: number | null; notListed: number | null; awaited: boolean; nextCopyAt: number | null } {
  const notListed = late.missing(lateIo.newestStored()), awaited = late.awaits(lateIo, now);
  return { listAsOf: late.listAsOf, notListed, awaited, nextCopyAt: awaited || notListed !== null ? late.nextCopy(lateIo, now) : null };
}

const stored = new Map<string, { etag: string | null; modified: string | null }>();
const answered = new Map<string, { etag: string | null; modified: string | null }>();

const readOnce = new Set<string>();

export function monthStored(year: number, month: number): void {
  const url = archiveUrl(year, month), v = answered.get(url);
  if (v && (v.etag || v.modified)) stored.set(url, v);
}

export function fetchMonthIfChanged(year: number, month: number): Promise<any[]> {
  const url = archiveUrl(year, month);

  answered.delete(url);
  return fetchMonth(year, month, stored.get(url), (v) => answered.set(url, v), (asOf) => late.listed(asOf));
}

export async function fetchMonth(
  year: number, month: number, known?: { etag: string | null; modified: string | null },
  got?: (v: { etag: string | null; modified: string | null }) => void,
  made?: (asOf: number) => void,
): Promise<any[]> {
  const url = archiveUrl(year, month);
  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT, Accept: 'application/json',
      ...(known?.etag ? { 'If-None-Match': known.etag } : known?.modified ? { 'If-Modified-Since': known.modified } : {}),
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status === 304 || res.ok) made?.(madeAt(res, Date.now()));
  if (res.status === 304) return [];
  if (res.status === 404) {
    if (!(await playerExists())) {
      throw new Error(`chess.com has no player "${playerName()}". If the account was renamed, set the new name in Settings`);
    }
    return [];
  }
  if (res.status === 429) throw new RateLimited(`rate limited (429) fetching ${url}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const data = await res.json() as { games?: any[] };
  got?.({ etag: res.headers.get('etag'), modified: res.headers.get('last-modified') });
  return data.games ?? [];
}

const MAX_CATCHUP_MONTHS = 12;
const MONTHS_PER_CYCLE = 3;

const monthIso = (idx: number) => new Date(Date.UTC(Math.floor(idx / 12), idx % 12, 1)).toISOString();

export interface MonthPlan {
  months: { year: number; month: number }[];
  gapFrom: string | null;
  truncated: boolean;
}

export function monthsToCheck(now = new Date(), lastCheckIso = getMeta('last_sync_check')): MonthPlan {

  const idxOf = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
  const nowIdx = idxOf(now);
  let startIdx = nowIdx;
  const lastCheck = lastCheckIso ? new Date(lastCheckIso) : null;
  if (lastCheck && !Number.isNaN(lastCheck.getTime())) startIdx = Math.min(startIdx, idxOf(lastCheck));

  if (now.getUTCDate() <= 3) startIdx = Math.min(startIdx, nowIdx - 1);
  const oldestIdx = nowIdx - (MAX_CATCHUP_MONTHS - 1);
  let gapFrom: string | null = null;
  if (startIdx < oldestIdx) { gapFrom = lastCheckIso ?? monthIso(startIdx); startIdx = oldestIdx; }
  const months: { year: number; month: number }[] = [];
  for (let i = startIdx; i <= nowIdx && months.length < MONTHS_PER_CYCLE; i++) {
    months.push({ year: Math.floor(i / 12), month: (i % 12) + 1 });
  }
  return { months, gapFrom, truncated: startIdx + months.length - 1 < nowIdx };
}

const UNSEEN_KEY = 'sync_unseen_games';

const UNSEEN_CAP = 500;

export function unseenGameIds(): string[] {
  try {
    const v = JSON.parse(getMeta(UNSEEN_KEY) || '[]') as unknown;
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

function noteUnseen(ids: string[]): void {
  if (!ids.length) return;
  const all = [...new Set([...unseenGameIds(), ...ids])];
  setMeta(UNSEEN_KEY, JSON.stringify(all.slice(-UNSEEN_CAP)));
}

export function markGamesSeen(): number {
  const n = unseenGameIds().length;
  if (n) setMeta(UNSEEN_KEY, '[]');
  return n;
}

export interface ArchiveFetch {

  ok: boolean;

  months: string[];

  fresh: NewGame[];
  error: string | null;

  truncated: boolean;
  gapFrom: string | null;

  rateLimited?: boolean;
}

export interface ArchiveFetchDeps {
  now?: Date;

  fetchMonth?: (year: number, month: number) => Promise<any[]>;

  look?: LookFor;
}

let loggedFailure: string | null = null;
let fetchInFlight: Promise<ArchiveFetch> | null = null;

export function fetchArchives(deps: ArchiveFetchDeps = {}): Promise<ArchiveFetch> {
  if (!fetchInFlight) {
    fetchInFlight = fetchArchivesOnce(deps).finally(() => { fetchInFlight = null; });
  }
  return fetchInFlight;
}

async function fetchArchivesOnce(deps: ArchiveFetchDeps): Promise<ArchiveFetch> {
  const now = deps.now ?? new Date(), before = answers;
  const get = deps.fetchMonth ?? fetchMonthIfChanged;
  const fresh: NewGame[] = [];
  const months: string[] = [];
  let plan: MonthPlan | null = null;
  let rateLimited = false;
  status.lastNewGames = 0;
  try {
    plan = monthsToCheck(now);
    const wait = !deps.fetchMonth && plan.months.every((m) => readOnce.has(archiveUrl(m.year, m.month))) && await late.listCanWait(lateIo, Date.now(), deps.look ?? 'timer');
    if (!wait) for (const { year, month } of plan.months) {
      const records = await get(year, month);
      answers++;

      for (let i = 0; i < records.length; i += 20) {
        const ingested = ingestRecords(records.slice(i, i + 20));
        fresh.push(...ingested);
        noteUnseen(ingested.map((g) => g.id));
        if (i + 20 < records.length) await new Promise((next) => setImmediate(next));
      }
      if (!deps.fetchMonth) { monthStored(year, month); readOnce.add(archiveUrl(year, month)); }
      months.push(`${year}-${String(month).padStart(2, '0')}`);
      status.lastNewGames = fresh.length;
    }

    if (!deps.fetchMonth && !plan.truncated) try {
      for await (const { games, early } of late.look(lateIo, Date.now(), deps.look ?? 'timer')) {
        const more = ingestRecords(games, { early });
        fresh.push(...more);
        noteUnseen(more.map((g) => g.id));
        status.lastNewGames = fresh.length;
        if (more.length) log(`${more.length} game(s) chess.com's list does not have yet`);
      }
    } catch (err) {
      rateLimited = err instanceof RateLimited;
      log(`no look past the list: ${(err as Error).message || String(err)}`);
    }
  } catch (err) {
    markNetFail(err, syncHost());
    status.lastError = (err as Error).message || String(err);
    status.offline = true;
    status.consecutiveFailures++;
    if (status.lastError !== loggedFailure) {
      loggedFailure = status.lastError;
      log(`fetch failed (${status.lastError}), local work continues; further identical failures stay quiet`);
    }
    if (fresh.length) log(`ingested ${fresh.length} new game(s) before the failure`);
    return { ok: false, months, fresh, error: status.lastError, truncated: plan?.truncated ?? false, gapFrom: plan?.gapFrom ?? null, rateLimited: err instanceof RateLimited };
  }

  if (answers === before) {
    status.lastCheck = now.toISOString();
    return { ok: true, months, fresh, error: null, truncated: false, gapFrom: plan.gapFrom };
  }
  markNetOk(syncHost());
  if (status.consecutiveFailures) log(`network back after ${status.consecutiveFailures} failed fetch(es)`);
  status.lastError = null;
  status.offline = false;
  status.consecutiveFailures = 0;
  loggedFailure = null;

  const last = plan.months[plan.months.length - 1];
  const nowIso = now.toISOString();

  if (last && months.length) setMeta('last_sync_check', plan.truncated
    ? new Date(Date.UTC(last.year, last.month - 1, 1)).toISOString() : nowIso);
  status.syncGapFrom = plan.gapFrom;
  setMeta('sync_gap_from', plan.gapFrom ?? '');
  status.lastCheck = nowIso;
  setMeta('last_sync_done', nowIso);
  if (plan.gapFrom) log(`catch-up window clamped: games before ${plan.gapFrom} need scripts/ingest_games.ts`);
  if (fresh.length) log(`ingested ${fresh.length} new game(s)${months.length ? ` from ${months.join(', ')}` : ''}`);
  return { ok: true, months, fresh, error: null, truncated: plan.truncated, gapFrom: plan.gapFrom, ...(rateLimited && { rateLimited }) };
}

const isAnalyzed = db.prepare('SELECT analyzed FROM games WHERE id = ?');

const BACKLOG_PER_CYCLE = 15;
const OFFLINE_BACKLOG_PER_CYCLE = 5;
const bumpAttempts = db.prepare('UPDATE games SET analyze_attempts = COALESCE(analyze_attempts,0)+1 WHERE id = ?');

async function drainBacklog(limit = BACKLOG_PER_CYCLE): Promise<number> {
  const rows = db.prepare(`
    SELECT id, pgn, color, time_class, result FROM games
    WHERE analyzed = 0 AND time_class IN ('rapid','blitz','classical') AND ply_count >= 12
      AND COALESCE(analyze_attempts, 0) < 3
    ORDER BY (result = 'loss') DESC, end_time DESC
    LIMIT ?
  `).all(limit) as NewGame[];
  let analyzed = 0;
  for (const g of rows) {
    const row = isAnalyzed.get(g.id) as { analyzed: number } | undefined;
    if (!row || row.analyzed === 1) continue;
    bumpAttempts.run(g.id);
    try {
      await analyzeGame({ id: g.id, pgn: g.pgn, color: g.color }, { priority: 'background' });
      analyzed++;
    } catch (err) {
      log(`backlog analysis failed for ${g.id}: ${(err as Error).message}`);
    }
  }
  return analyzed;
}

const REDEEPEN_PER_CYCLE = Number(process.env.REDEEPEN_PER_CYCLE || 6);

async function redeepenBatch(): Promise<number> {
  const rows = db.prepare(`
    SELECT id, pgn, color FROM games
    WHERE analyzed = 1 AND time_class IN ('rapid','blitz','classical') AND ply_count >= 12
      AND COALESCE(analyze_depth, 0) < ?
    ORDER BY (result = 'loss') DESC, COALESCE(analyze_depth,0) ASC, end_time DESC
    LIMIT ?
  `).all(ANALYZE_DEPTH, REDEEPEN_PER_CYCLE) as { id: string; pgn: string; color: 'white' | 'black' }[];
  let n = 0;
  for (const g of rows) {
    try { await analyzeGame({ id: g.id, pgn: g.pgn, color: g.color }, { priority: 'background' }); n++; }
    catch (err) { log(`re-deepen failed for ${g.id}: ${(err as Error).message}`); }
  }
  if (n) log(`re-deepened ${n} game(s) to depth ${ANALYZE_DEPTH}`);
  return n;
}

async function analyzeNewGames(games: NewGame[]): Promise<number> {
  let analyzed = 0;
  for (const g of games) {
    if (g.time_class !== 'rapid' && g.time_class !== 'blitz') continue;

    const row = isAnalyzed.get(g.id) as { analyzed: number } | undefined;
    if (!row || row.analyzed === 1) continue;
    try {
      const mistakes = await analyzeGame({ id: g.id, pgn: g.pgn, color: g.color }, { priority: 'background' });
      analyzed++;
      log(`analyzed ${g.id} (${g.time_class}, ${g.result}): ${mistakes} mistakes`);
    } catch (err) {
      log(`analysis failed for ${g.id}: ${(err as Error).message}`);
    }
  }
  return analyzed;
}

let cycleRunning = false;

export async function runSyncCycle(): Promise<void> {
  if (cycleRunning) { log('cycle already running, skipping'); return; }
  cycleRunning = true;
  status.running = true;
  status.lastNewGames = 0;
  status.lastAnalyzed = 0;
  try {

    const fetched = await fetchArchives();
    const fresh = fetched.fresh;
    const fetchOk = fetched.ok;

    const offline = isOffline();
    if (offline && process.env.CHESSLAB_OFFLINE_ANALYSIS === '0') {
      log('offline: local analysis skipped (CHESSLAB_OFFLINE_ANALYSIS=0)');
    } else {

      status.lastAnalyzed = await analyzeNewGames(fresh);
      const drained = await drainBacklog(offline ? OFFLINE_BACKLOG_PER_CYCLE : BACKLOG_PER_CYCLE);
      status.lastAnalyzed += drained;
      if (drained === 0) status.lastAnalyzed += await redeepenBatch();

      const absorbed = absorbNewMistakes();
      if (absorbed) log(`absorbed ${absorbed} new mistake(s) into the model`);
    }

    const now = new Date().toISOString();
    status.lastCheck = now;
    setMeta('last_sync_done', now);
    log(`cycle done: ${fresh.length} new, ${status.lastAnalyzed} analyzed${fetchOk ? '' : ' (offline)'}`);
  } catch (err) {

    status.lastError = (err as Error).message;
    log(`cycle failed: ${status.lastError}`);
  } finally {
    cycleRunning = false;
    status.running = false;
  }
}

let started = false;
let timer: NodeJS.Timeout | null = null;

export function legacyLoopStarted(): boolean {
  return started;
}

function nextDelayMs(): number {
  return Math.min(SYNC_INTERVAL_MS * 2 ** Math.min(status.consecutiveFailures, 3), MAX_BACKOFF_MS);
}

function schedule(delay: number) {
  if (timer) clearTimeout(timer);
  status.nextRunAt = Date.now() + delay;
  timer = setTimeout(async () => {
    await runSyncCycle();
    schedule(nextDelayMs());
  }, delay);
  timer.unref?.();
}

export function resetSyncBackoff() {
  if (!started) return;
  schedule(SYNC_INTERVAL_MS);
}

export function startAutoSyncLoop() {
  if (started) return;
  started = true;

  try {
    const absorbed = absorbNewMistakes();
    if (absorbed) log(`boot: absorbed ${absorbed} pending mistake(s)`);
  } catch (err) {
    log(`boot absorb failed: ${(err as Error).message}`);
  }

  schedule(FIRST_RUN_DELAY_MS);
  log(`auto-sync armed: first run in ${FIRST_RUN_DELAY_MS / 1000}s, then every ${SYNC_INTERVAL_MS / 60000}min (x2 per failure, cap ${MAX_BACKOFF_MS / 3600000}h)`);
}
