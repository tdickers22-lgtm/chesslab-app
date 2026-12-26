import { HERE, SITE } from '../../../shared/where';
import { pageState } from '../lib/pageState';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { NO_ANSWER, api } from '../lib/api';
import { NEEDS, WORKS, needsHeading } from '../lib/offlineStory';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';

export interface NetInfo {
  online: boolean;
  since: number;
  consecutiveFailures: number;
  lastError: string | null;
  lastErrorCode: string | null;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  lastHost: string | null;
  detail: string;
}
export interface SyncInfo {
  lastCheck: string | null;
  running: boolean;
  lastNewGames: number;
  lastAnalyzed: number;
  lastError: string | null;
  totalGames: number;
  pendingAnalysis: number;
  nextRunInMs: number | null;
  ratedOnlyNews?: boolean;
  fetching?: boolean;
  analysing?: boolean;
  analysedTotal?: number;
}
export interface NetState {
  net: NetInfo | null;
  sync: SyncInfo | null;
  serverDown: boolean;
  offline: boolean;
  detail: string;
}

const POLL_MS = 60_000;
const STALE_MS = 24 * 3600_000;

let state: NetState = { net: null, sync: null, serverDown: false, offline: false, detail: 'Checking…' };
const subs = new Set<() => void>();
let started = false;

const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

function emit(patch: Partial<NetState>): void {
  const next: NetState = { ...state, ...patch };
  const bo = browserOffline();
  next.offline = bo || next.serverDown || (next.net ? !next.net.online : false);
  next.detail = next.serverDown ? NO_ANSWER
    : next.net && !next.net.online ? next.net.detail
    : bo ? 'Offline: this device has no network connection'
    : next.net?.detail ?? 'Checking…';
  state = next;
  subs.forEach((f) => f());
}

let touchedAt = Date.now();

const SOON_MS = 8_000;
let soon: number | undefined;

async function refresh(): Promise<void> {

  const [n, s] = await Promise.allSettled([api<NetInfo>('/health/net'), api<SyncInfo>(`/sync/status?page=${pageState(document.hidden, Date.now() - touchedAt)}`)]);
  emit({
    net: n.status === 'fulfilled' ? n.value : state.net,
    sync: s.status === 'fulfilled' ? s.value : state.sync,
    serverDown: n.status === 'rejected' && s.status === 'rejected',
  });
  window.clearTimeout(soon);
  if (s.status === 'fulfilled' && (s.value.fetching || s.value.analysing) && !document.hidden) soon = window.setTimeout(() => { void refresh(); }, SOON_MS);
}

async function back(): Promise<void> {
  touchedAt = Date.now();
  await api('/sync/refresh', { json: {} }).catch(() => {  });
  void refresh();
}

function start(): void {
  if (started) return;
  started = true;
  const kick = () => { emit({}); void refresh(); };
  window.addEventListener('online', kick);
  window.addEventListener('offline', kick);
  const touched = () => { touchedAt = Date.now(); };
  for (const e of ['pointerdown', 'pointermove', 'keydown', 'scroll']) window.addEventListener(e, touched, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void back(); });
  window.setInterval(() => { void refresh(); }, POLL_MS);
  void refresh();
  void back();
}

function subscribe(cb: () => void): () => void {
  start();
  subs.add(cb);
  return () => { subs.delete(cb); };
}

export function useNet(): NetState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function useArrivals(cb: () => void): void {
  const { sync } = useNet();
  const key = sync ? `${sync.totalGames}/${sync.analysedTotal ?? 0}` : null;
  const last = useRef<string | null>(null), call = useRef(cb);
  call.current = cb;
  useEffect(() => {
    if (key === null) return;
    if (last.current !== null && last.current !== key) call.current();
    last.current = key;
  }, [key]);
}

export function useOffline(): boolean {
  return useNet().offline;
}

export function ago(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return 'moments';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'}`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'}`;
}
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function Popover({ st, onClose }: { st: NetState; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const s = st.sync;
  const lastCheckMs = s?.lastCheck ? Date.parse(s.lastCheck) : NaN;

  const trySync = async () => {
    setBusy(true);

    try { await api('/sync/now', { json: {} }); } catch {  }
    setTimeout(() => { void refresh(); setBusy(false); }, 1500);
  };

  return (
    <Sheet open title={st.serverDown ? 'ChessLab does not answer' : st.offline ? 'No internet' : 'Online'} onClose={onClose}>
      <p className="ui-muted">{st.detail}</p>
      {st.serverDown ? (SITE ? null : <p>Everything here needs the computer ChessLab runs on.</p>) : <div className="net-cols">
        <div>
          <h3>Works without internet</h3>
          <ul>{WORKS.map(([what, why]) => <li key={what}>{what}<span>{why}</span></li>)}</ul>
        </div>
        <div>
          <h3>{needsHeading()}</h3>
          <ul>{NEEDS.map(([what, why]) => <li key={what}>{what}<span>{why}</span></li>)}</ul>
        </div>
      </div>}
      <p className="kv">
        <span>Last sync <b>{Number.isFinite(lastCheckMs) ? `${ago(Date.now() - lastCheckMs)} ago` : 'never'}</b></span>
        {s && <span>Games <b>{s.totalGames.toLocaleString('en-US')}</b></span>}
        {s && <span>Waiting for analysis <b>{s.pendingAnalysis}</b></span>}
        <span>Next look <b>{s?.running ? 'now' : s?.nextRunInMs != null ? `in ${ago(s.nextRunInMs)}` : 'not planned'}</b></span>
        {st.net?.lastSuccessAt && !st.net.online && <span>Last online <b>{ago(Date.now() - st.net.lastSuccessAt)} ago</b></span>}
        {st.net?.lastHost && !st.net.online && <span>Not reached: <b>{st.net.lastHost}</b></span>}
      </p>
      {s?.lastError && <p className="ui-error">The last sync failed: {s.lastError}</p>}
      <p className="ui-row">
        <Button disabled={busy} onClick={trySync}>{busy ? 'Trying' : 'Sync now'}</Button>
        <Button variant="plain" onClick={() => void refresh()}>Check again</Button>
      </p>
    </Sheet>
  );
}

export default function NetStatus({ quiet = false }: { quiet?: boolean }) {
  const st = useNet();
  const [open, setOpen] = useState(false);

  const lastCheckMs = st.sync?.lastCheck ? Date.parse(st.sync.lastCheck) : NaN;
  const sinceSync = Number.isFinite(lastCheckMs) ? Date.now() - lastCheckMs : null;
  const queued = st.sync?.pendingAnalysis ?? 0;
  const stale = !st.offline && st.sync != null && (sinceSync === null || sinceSync > STALE_MS);

  const cls = st.offline ? 'offline' : stale ? 'stale' : 'ok';
  const label = st.serverDown ? 'ChessLab does not answer'
    : st.offline
    ? 'No internet, training still works'
    : stale
      ? `${sinceSync === null ? 'Never synced' : `Last synced ${ago(sinceSync)} ago`}${queued ? `, ${plural(queued, 'game')} waiting` : ''}`
      : sinceSync === null ? `Everything is ${HERE}` : `Synced ${ago(sinceSync)} ago`;

  return (
    <>
      {(!quiet || cls !== 'ok') && <button className={`net-pill ${cls}`} title={st.detail} onClick={() => setOpen(true)}>
        <span className={`net-dot ${cls}`} />
        <span className="net-pill-text">{label}</span>
      </button>}
      {open && <Popover st={st} onClose={() => setOpen(false)} />}
    </>
  );
}
