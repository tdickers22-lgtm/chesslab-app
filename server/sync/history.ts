import { db, getMeta, setMeta } from '../db/index';
import { playerName } from '../../shared/identity';
import { chesscomApiBase, RateLimited } from './index';
import { CLIENT_NAME } from '../net/client';
import { ingestRecords } from './ingest';

export const STARTER_GAMES = 60;

export const STARTER_FAST = 12;
const LIST_KEY = 'history_months';
const STARTER_KEY = 'starter_games';
const TIMEOUT_MS = 30_000;

const SLICE = 20;

export interface HistoryStatus {

  running: boolean;

  left: number | null;
  total: number;
  games: number;
  error: string | null;
}
const state = { running: false, total: 0, error: null as string | null };

const monthsLeft = (): string[] | null => {
  const raw = getMeta(LIST_KEY);
  if (raw === null) return null;
  try { const v = JSON.parse(raw) as unknown; return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
};

export function historyStatus(): HistoryStatus {
  const left = monthsLeft();
  const games = Number(db.prepare('SELECT COUNT(*) FROM games').pluck().get());

  return { running: state.running || !!left?.length, left: left?.length ?? null, total: Math.max(state.total, left?.length ?? 0), games, error: state.error };
}

export function starterLeft(): number {
  const want = Number(getMeta(STARTER_KEY) ?? 0) || 0;
  if (!want) return 0;
  const done = Number(db.prepare('SELECT COUNT(*) FROM games WHERE analyzed = 1').pluck().get());
  if (done >= want) { setMeta(STARTER_KEY, '0'); return 0; }
  return want - done;
}
export const starterFast = (): boolean => starterLeft() > STARTER_GAMES - STARTER_FAST;

async function get(url: string): Promise<any> {
  const res = await fetch(url, { headers: { 'User-Agent': CLIENT_NAME, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 429) throw new RateLimited('chess.com asked to slow down');
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`chess.com answered ${res.status}`);
  return res.json();
}
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const player = () => `${chesscomApiBase()}/pub/player/${encodeURIComponent(playerName().toLowerCase())}`;

export async function startHistory(): Promise<void> {
  const list = (await get(`${player()}/games/archives`)) as { archives?: string[] } | null;
  const months = (list?.archives ?? []).map((u) => u.match(/(\d{4})\/(\d{2})$/)).filter((m): m is RegExpMatchArray => !!m)
    .map((m) => `${m[1]}-${m[2]}`).sort().reverse();
  setMeta(LIST_KEY, JSON.stringify(months));
  setMeta(STARTER_KEY, String(STARTER_GAMES));

  setMeta('last_sync_check', new Date().toISOString());
  state.total = months.length;
  void runHistory();
}

let stopped = false;
export function stopHistory(): void { stopped = true; }

export async function runHistory(onMonth: () => void = () => listener?.()): Promise<void> {
  if (state.running || !playerName()) return;
  stopped = false;
  let left = monthsLeft();
  if (!left?.length) return;
  state.running = true;
  state.total = Math.max(state.total, left.length);
  let failures = 0;
  try {
    while (left?.length && !stopped) {
      const month: string = left[0];
      try {
        const data = (await get(`${player()}/games/${month.replace('-', '/')}`)) as { games?: any[] } | null;
        const games = (data?.games ?? []).slice().sort((a, b) => (b.end_time ?? 0) - (a.end_time ?? 0));
        for (let i = 0; i < games.length && !stopped; i += SLICE) {
          ingestRecords(games.slice(i, i + SLICE));
          await wait(5);
        }
        if (stopped) break;
        left = (monthsLeft() ?? []).filter((m) => m !== month);
        setMeta(LIST_KEY, JSON.stringify(left));
        state.error = null; failures = 0;
        onMonth();
        await wait(300);
      } catch (err) {
        failures++;
        state.error = (err as Error).message || String(err);
        console.warn(`[history] ${month}: ${state.error}`);
        await wait(err instanceof RateLimited ? 60_000 : Math.min(60_000, 2000 * 2 ** failures));
      }
    }
  } finally { state.running = false; }
  if (!stopped) console.log(`[history] all months are in: ${historyStatus().games} games`);
}

let listener: (() => void) | null = null;

export function onHistoryMonth(fn: () => void): void { listener = fn; }
