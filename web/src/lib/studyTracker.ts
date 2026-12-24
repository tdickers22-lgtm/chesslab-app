import { useEffect } from 'react';
import {
  routeMode, THINKING_MODES, IDLE_MS, THINKING_IDLE_MS, BUSY_IDLE_MS, TAIL_MS, ARM_BACKDATE_MS, SUSPEND_GAP_MS,
  SEGMENT_ROLL_MS, MAX_SEGMENT_AGE_MS, SEND_MAX_ITEMS, HEARTBEAT_MS, TICK_MS,
  type StudyDevice, type StudyItemOut, type StudyMode, type StudySegmentIn,
} from '../../../shared/study';
import { studyModeFor } from '../../../shared/routes';

export const STORE_PREFIX = 'chesslab.study.seg.';
const CLOSE_SEND_DELAY_MS = 2_000;
const BACKOFF_MS = 60_000;
const MOVE_THROTTLE_MS = 2_000;

export interface StoredSegment extends StudySegmentIn {
  v: number;
  sentV: number;
  closed: boolean;
  owner: string;
  touchedAt: number;
}

export interface SendCtx { device: StudyDevice; sim: boolean; final: boolean }
export interface StudyTransport {

  send(segments: StoredSegment[], ctx: SendCtx): Promise<StudyItemOut[] | null>;

  beacon?(segments: StoredSegment[], ctx: SendCtx): Promise<StudyItemOut[] | null> | boolean | void;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

export interface TrackerDeps {
  device: StudyDevice;
  sim?: boolean;
  requireFocus: boolean;
  storage: StorageLike;
  transport: StudyTransport;
  newId: () => string;
  heartbeatMs: number;
  now: () => number;
  owner?: string;
}

export interface StudyTracker {
  input(t: number): void;
  setVisible(v: boolean, t: number): void;
  setFocused(f: boolean, t: number): void;
  setCovered(c: boolean, t: number): void;
  setRoute(pathname: string, t: number): void;
  setMode(mode: StudyMode | null, route: string, t: number): void;
  setBusy(key: string, on: boolean, t: number): void;
  setBoard(on: boolean, t: number): void;
  tick(t: number): void;
  pageHide(t: number): void;
  flush(): Promise<void>;
  snapshot(): { open: StoredSegment | null; limitMs: number; eligible: boolean; boards: number; busy: string[] };
}

export const wire = (s: StoredSegment): StudySegmentIn => ({ clientId: s.clientId, mode: s.mode, route: s.route, start: s.start, end: s.end });

export function createStudyTracker(deps: TrackerDeps): StudyTracker {
  const owner = deps.owner ?? deps.newId();
  const st = deps.storage;
  let visible = false, focused = false, covered = false;
  let mode: StudyMode | null = null, route = '';
  let lastEvidence = -Infinity;
  let armedAt: number | null = null;
  let lastTick: number | null = null;
  let open: StoredSegment | null = null;
  const busy = new Set<string>();
  let boards = 0;
  let sendDueAt: number | null = null;
  let lastSendAt = -Infinity;
  let backoffUntil = -Infinity;
  let inflight = false;

  const limit = () => (busy.size ? BUSY_IDLE_MS : boards > 0 || (mode !== null && THINKING_MODES.has(mode)) ? THINKING_IDLE_MS : IDLE_MS);
  const eligible = () => visible && !covered && (focused || !deps.requireFocus) && mode !== null;

  const keyOf = (id: string) => STORE_PREFIX + id;
  const persist = (s: StoredSegment, t: number) => {
    s.touchedAt = t;
    try { st.setItem(keyOf(s.clientId), JSON.stringify(s)); } catch {  }
  };
  const read = (id: string): StoredSegment | null => {
    try { return JSON.parse(st.getItem(keyOf(id)) || 'null'); } catch { return null; }
  };
  const remove = (id: string) => { try { st.removeItem(keyOf(id)); } catch {  } };

  function openSeg(start: number, t: number) {
    open = { clientId: deps.newId(), mode: mode as StudyMode, route, start, end: Math.max(start, t), v: 1, sentV: 0, closed: false, owner, touchedAt: t };
    persist(open, t);
  }

  function close(end: number, t: number) {
    if (!open) return;
    const s = open;
    open = null;
    s.end = Math.max(s.end, Math.min(end, t));
    if (s.end <= s.start && s.sentV === 0) { remove(s.clientId); return; }
    s.closed = true;
    s.v++;
    persist(s, t);
    sendDueAt = t + CLOSE_SEND_DELAY_MS;
  }

  function closeAway(t: number) {
    if (!open) return;
    close(t - lastEvidence <= IDLE_MS ? t : lastEvidence + TAIL_MS, t);
  }

  function arm(t: number) {
    if (eligible()) armedAt = t;
  }

  function input(t: number) {
    if (!eligible()) return;
    if (open && t - lastEvidence > limit()) close(lastEvidence + TAIL_MS, t);
    lastEvidence = t;
    if (!open) openSeg(armedAt != null && t - armedAt <= ARM_BACKDATE_MS && armedAt <= t ? armedAt : t, t);
    armedAt = null;
  }

  function setMode(next: StudyMode | null, path: string, t: number) {
    if (next === mode) { route = path; return; }
    const recent = t - lastEvidence <= limit();
    if (open) close(recent ? t : lastEvidence + TAIL_MS, t);
    mode = next;
    route = path;
    if (mode !== null && eligible() && recent) openSeg(t, t);
  }

  function creditUntilDrop(before: number, t: number) {
    if (!open || limit() >= before) return;
    if (t - lastEvidence <= IDLE_MS && t > open.end) { open.end = t; open.v++; persist(open, t); }
  }

  function roll(t: number) {
    if (!open) return;
    const prev = open;
    close(prev.end, t);
    open = { clientId: deps.newId(), mode: prev.mode as StudyMode, route: prev.route, start: prev.end, end: prev.end, v: 1, sentV: 0, closed: false, owner, touchedAt: t };
    persist(open, t);
  }

  function tick(t: number) {
    if (lastTick != null && t - lastTick > SUSPEND_GAP_MS && open) {

      closeAway(lastTick);
    }
    lastTick = t;
    if (open && !eligible()) closeAway(t);
    else if (open && t - lastEvidence > limit()) close(lastEvidence + TAIL_MS, t);
    else if (open) {
      const e = Math.min(t, lastEvidence + TAIL_MS);
      if (e > open.end) { open.end = e; open.v++; persist(open, t); }
      else if (t - open.touchedAt >= deps.heartbeatMs / 2) persist(open, t);
      if (open.end - open.start >= SEGMENT_ROLL_MS) roll(t);
    }
    maybeSend(t);
  }

  function collect(t: number): StoredSegment[] {
    const keys: string[] = [];
    for (let i = 0; i < st.length; i++) {
      const k = st.key(i);
      if (k && k.startsWith(STORE_PREFIX)) keys.push(k);
    }
    const out: StoredSegment[] = [];
    for (const k of keys) {
      const id = k.slice(STORE_PREFIX.length);
      let s = open && open.clientId === id ? open : read(id);
      if (!s || typeof s.start !== 'number' || typeof s.end !== 'number') { remove(id); continue; }
      if (t - s.start > MAX_SEGMENT_AGE_MS) { remove(id); continue; }
      if (s !== open && !s.closed) {
        const dead = s.owner === owner || t - (s.touchedAt ?? 0) >= 2 * deps.heartbeatMs;
        if (!dead) continue;
        s = { ...s, closed: true, v: s.v + 1 };
        persist(s, t);
      }
      if (s.v > s.sentV) out.push(s);
    }
    return out.sort((a, b) => a.start - b.start);
  }

  function apply(results: StudyItemOut[] | null, sent: Map<string, number>, t: number): boolean {
    if (!results) return false;
    let ok = true;
    for (const r of results) {
      const sv = sent.get(r?.clientId);
      if (sv == null) continue;
      const s = open && open.clientId === r.clientId ? open : read(r.clientId);
      if (!s) continue;
      if (r.status === 'ok' || r.status === 'duplicate') {
        s.sentV = Math.max(s.sentV, sv);
        if (s.closed && s.sentV >= s.v) remove(s.clientId);
        else persist(s, s === open ? t : s.touchedAt);
      } else if (r.status === 'rejected') {
        remove(s.clientId);
        if (s === open) open = null;
      } else {
        ok = false;
      }
    }
    return ok;
  }

  const ctx = (final: boolean): SendCtx => ({ device: deps.device, sim: !!deps.sim, final });

  function hasUnsent(t: number): boolean {
    if (open && open.v > open.sentV) return true;
    return collect(t).length > 0;
  }

  function maybeSend(t: number) {
    if (inflight || t < backoffUntil) return;
    const due = (sendDueAt != null && t >= sendDueAt) || (t - lastSendAt >= deps.heartbeatMs && hasUnsent(t));
    if (due) void flushAt(t);
  }

  async function flushAt(t: number) {
    if (inflight) return;
    inflight = true;
    lastSendAt = t;
    sendDueAt = null;
    try {
      const all = collect(t);
      const segs = all.slice(0, SEND_MAX_ITEMS);
      if (!segs.length) return;
      const sent = new Map(segs.map((s) => [s.clientId, s.v] as [string, number]));
      let res: StudyItemOut[] | null = null;
      try { res = await deps.transport.send(segs.map((s) => ({ ...s })), ctx(false)); } catch { res = null; }
      const now = deps.now();
      if (!apply(res, sent, now)) backoffUntil = now + BACKOFF_MS;
      else if (all.length > segs.length) sendDueAt = now;
    } finally {
      inflight = false;
    }
  }

  function pageHide(t: number) {
    visible = false;
    closeAway(t);
    const b = deps.transport.beacon;
    if (!b) return;
    const segs = collect(t).slice(-SEND_MAX_ITEMS);
    if (!segs.length) return;
    const sent = new Map(segs.map((s) => [s.clientId, s.v] as [string, number]));
    let r: ReturnType<NonNullable<StudyTransport['beacon']>>;
    try { r = b(segs.map((s) => ({ ...s })), ctx(true)); } catch { return; }
    if (r && typeof (r as Promise<unknown>).then === 'function') {
      (r as Promise<StudyItemOut[] | null>).then((res) => { apply(res, sent, deps.now()); }, () => {});
    }

  }

  return {
    input,
    setVisible(v, t) {
      if (v === visible) return;
      visible = v;
      if (v) arm(t); else closeAway(t);
    },
    setFocused(f, t) {
      if (f === focused) return;
      focused = f;
      if (!deps.requireFocus) return;
      if (f) arm(t); else closeAway(t);
    },
    setCovered(c, t) {
      if (c === covered) return;
      covered = c;
      if (c) closeAway(t); else arm(t);
    },
    setRoute(pathname, t) { setMode(routeMode(pathname), pathname, t); },
    setMode,
    setBusy(key, on, t) {
      const before = limit();
      if (on) busy.add(key); else busy.delete(key);
      creditUntilDrop(before, t);
    },
    setBoard(on, t) {
      const before = limit();
      boards = Math.max(0, boards + (on ? 1 : -1));
      creditUntilDrop(before, t);
    },
    tick,
    pageHide,
    flush: () => flushAt(deps.now()),
    snapshot: () => ({ open: open ? { ...open } : null, limitMs: limit(), eligible: eligible(), boards, busy: [...busy] }),
  };
}

export interface ShellMarker { app?: string; device?: string; simulator?: boolean; build?: string }

export function detectDevice(env: { hostname: string; ua: string; maxTouchPoints: number; shell?: ShellMarker | null }): { device: StudyDevice; sim: boolean } {
  const sim = !!env.shell?.simulator;
  const d = env.shell?.device;
  if (d === 'mac' || d === 'phone-full' || d === 'phone-pocket' || d === 'web') return { device: d, sim };
  const host = (env.hostname || '').toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') return { device: 'mac', sim };
  const ios = /iPhone|iPad|iPod/.test(env.ua) || (/Macintosh/.test(env.ua) && env.maxTouchPoints > 1);
  if (ios) return { device: 'phone-full', sim };
  return { device: 'web', sim };
}

export interface StudyTrackerHandle { tracker: StudyTracker; device: StudyDevice; stop(): void }

let handle: StudyTrackerHandle | null = null;
let pendingRoute: { mode: StudyMode | null; route: string; viaPath: boolean } | null = null;
const pendingBusy = new Set<string>();
let pendingBoards = 0;
let pendingCovered = false;

function randomId(): string {
  const c = globalThis.crypto as (Crypto & { randomUUID?: () => string }) | undefined;
  return c?.randomUUID ? c.randomUUID() : `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function httpStudyTransport(url = '/api/study/segments'): StudyTransport {
  const body = (segs: StoredSegment[], c: SendCtx) => JSON.stringify({ device: c.device, ...(c.sim ? { sim: true } : {}), segments: segs.map(wire) });
  return {
    async send(segs, c) {
      try {
        const r = await fetch(url, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: body(segs, c) });
        if (!r.ok) return null;
        const j = await r.json();
        return Array.isArray(j?.results) ? j.results : null;
      } catch { return null; }
    },
    beacon(segs, c) {
      try {
        const nav = globalThis.navigator as Navigator | undefined;
        return !!nav?.sendBeacon?.(url, new Blob([body(segs, c)], { type: 'text/plain;charset=UTF-8' }));
      } catch { return false; }
    },
  };
}

export function startStudyTracking(opts: { transport: StudyTransport; device?: StudyDevice; heartbeatMs?: number }): StudyTrackerHandle | null {
  if (handle) return handle;
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  let storage: StorageLike;
  try { storage = window.localStorage; } catch { return null; }
  const shell = (window as unknown as { chesslabShell?: ShellMarker }).chesslabShell ?? null;
  const nav = globalThis.navigator as Navigator | undefined;
  const detected = detectDevice({ hostname: location.hostname, ua: nav?.userAgent ?? '', maxTouchPoints: nav?.maxTouchPoints ?? 0, shell });
  const device = opts.device ?? detected.device;
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const tracker = createStudyTracker({
    device, sim: detected.sim, requireFocus: !coarse, storage, transport: opts.transport,
    newId: randomId, heartbeatMs: opts.heartbeatMs ?? HEARTBEAT_MS, now: () => Date.now(),
  });
  const now = () => Date.now();

  tracker.setCovered(pendingCovered, now());
  for (const k of pendingBusy) tracker.setBusy(k, true, now());
  for (let i = 0; i < pendingBoards; i++) tracker.setBoard(true, now());
  if (pendingRoute) {
    if (pendingRoute.viaPath) tracker.setRoute(pendingRoute.route, now());
    else tracker.setMode(pendingRoute.mode, pendingRoute.route, now());
  }
  tracker.setFocused(document.hasFocus(), now());
  tracker.setVisible(document.visibilityState === 'visible', now());

  let lastMove = -Infinity, lastTouchMove = -Infinity;
  const onInput = (e: Event) => { if (e.isTrusted) tracker.input(now()); };
  const onPointerMove = (e: PointerEvent) => {
    if (!e.isTrusted || !(e.movementX || e.movementY)) return;
    const t = now();
    if (t - lastMove < MOVE_THROTTLE_MS) return;
    lastMove = t;
    tracker.input(t);
  };
  const onTouchMove = (e: TouchEvent) => {
    if (!e.isTrusted) return;
    const t = now();
    if (t - lastTouchMove < MOVE_THROTTLE_MS) return;
    lastTouchMove = t;
    tracker.input(t);
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') tracker.setVisible(true, now());
    else tracker.pageHide(now());
  };

  const onFocus = (e: Event) => { if (e.target === window) tracker.setFocused(true, now()); };
  const onBlur = (e: Event) => { if (e.target === window) tracker.setFocused(false, now()); };
  const onPageHide = () => tracker.pageHide(now());
  const onPageShow = () => tracker.setVisible(document.visibilityState === 'visible', now());

  const cap: AddEventListenerOptions = { capture: true, passive: true };
  const winEvents: Array<[string, EventListener]> = [
    ['pointerdown', onInput], ['keydown', onInput], ['wheel', onInput], ['touchstart', onInput],
    ['pointermove', onPointerMove as EventListener], ['touchmove', onTouchMove as EventListener],
    ['focus', onFocus], ['blur', onBlur], ['pagehide', onPageHide], ['pageshow', onPageShow],
  ];
  for (const [n, f] of winEvents) window.addEventListener(n, f, cap);
  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('freeze', onPageHide);
  const iv = window.setInterval(() => tracker.tick(now()), TICK_MS);

  window.setTimeout(() => { void tracker.flush(); }, CLOSE_SEND_DELAY_MS);

  handle = {
    tracker, device,
    stop() {
      for (const [n, f] of winEvents) window.removeEventListener(n, f, cap);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('freeze', onPageHide);
      clearInterval(iv);
      tracker.pageHide(now());
      handle = null;
    },
  };
  return handle;
}

export function studyModeOfUrl(pathname: string, search = ''): StudyMode | null {
  const m = studyModeFor(pathname, search);
  return m === undefined ? routeMode(pathname) : m;
}

export function studyRoute(pathname: string, search = ''): void {
  const mode = studyModeOfUrl(pathname, search);
  if (handle) handle.tracker.setMode(mode, pathname, Date.now());
  else pendingRoute = { mode, route: pathname, viaPath: false };
}

export function studyMode(mode: StudyMode | null, route: string): void {
  if (handle) handle.tracker.setMode(mode, route, Date.now());
  else pendingRoute = { mode, route, viaPath: false };
}

export function setStudyCovered(covered: boolean): void {
  pendingCovered = covered;
  handle?.tracker.setCovered(covered, Date.now());
}

export function setStudyBusy(key: string, on: boolean): void {
  if (on) pendingBusy.add(key); else pendingBusy.delete(key);
  handle?.tracker.setBusy(key, on, Date.now());
}

function setStudyBoard(on: boolean): void {
  pendingBoards = Math.max(0, pendingBoards + (on ? 1 : -1));
  handle?.tracker.setBoard(on, Date.now());
}

export function useStudyBusy(key: string, on: boolean): void {
  useEffect(() => {
    if (!on) return;
    setStudyBusy(key, true);
    return () => setStudyBusy(key, false);
  }, [key, on]);
}

export function useStudyBoard(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    setStudyBoard(true);
    return () => setStudyBoard(false);
  }, [active]);
}
