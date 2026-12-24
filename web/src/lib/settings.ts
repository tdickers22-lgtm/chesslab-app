import { useSyncExternalStore } from 'react';
import { DEFAULT_PREFS, cleanPrefs, type PrefKey, type Prefs } from '../../../shared/prefs';

const KEY = 'chesslab_prefs';
const OLD_KEY = 'chesslab_settings';
const OLD_OVERLAYS = 'chesslab.review.overlays';

interface Stored { prefs: Partial<Prefs>; unsent: Partial<Prefs>; took?: boolean }

const parse = (raw: string | null): any => { try { return JSON.parse(raw ?? 'null'); } catch { return null; } };
const store = { get: (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {  } } };

export function oldSettings(read: (k: string) => string | null = store.get): Partial<Prefs> {
  const s = parse(read(OLD_KEY)) ?? {};
  const v = parse(read(OLD_OVERLAYS));
  return cleanPrefs({
    ...(s.theme ? { 'appearance.theme': s.theme } : {}),
    ...(typeof s.sound === 'boolean' ? { 'board.sound': s.sound } : {}),
    ...(typeof s.boardCoords === 'boolean' ? { 'board.coords': s.boardCoords } : {}),
    ...(v && typeof v === 'object' ? { 'review.threats': v.threats === true, 'review.checks': v.checks === true, 'review.control': v.control === true } : {}),
  });
}

function load(): Stored {
  const raw = parse(store.get(KEY));
  if (!raw || typeof raw !== 'object') return { prefs: oldSettings(), unsent: {} };
  return { prefs: cleanPrefs(raw.prefs), unsent: cleanPrefs(raw.unsent), took: raw.took === true };
}

let stored: Stored = load();
let current: Prefs = { ...DEFAULT_PREFS, ...stored.prefs };
const listeners = new Set<() => void>();

function commit(next: Prefs, unsent: Partial<Prefs>, took = stored.took): void {
  current = next;
  const differs = Object.fromEntries(Object.entries(next).filter(([k, v]) => DEFAULT_PREFS[k as PrefKey] !== v)) as Partial<Prefs>;
  stored = { prefs: differs, unsent, took };
  store.set(KEY, JSON.stringify(stored));
  applySettings();
  listeners.forEach((f) => f());
}

export const prefs = (): Prefs => current;
export const pref = <K extends PrefKey>(k: K): Prefs[K] => current[k];
export function onPrefs(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
export const usePrefs = (): Prefs => useSyncExternalStore(onPrefs, prefs, prefs);
export const usePref = <K extends PrefKey>(k: K): Prefs[K] => usePrefs()[k];

let online = false, sending = false;

async function send(): Promise<void> {
  const patch = stored.unsent;
  if (!online || sending || !Object.keys(patch).length) return;
  sending = true;
  try {
    const res = await fetch('/api/prefs', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });

    if (!res.ok && res.status !== 400) return;
  } catch { return; } finally { sending = false; }
  const left = Object.fromEntries(Object.entries(stored.unsent).filter(([k, v]) => (patch as Record<string, unknown>)[k] !== v)) as Partial<Prefs>;
  commit(current, left);
  if (Object.keys(left).length) void send();
}

export function setPref<K extends PrefKey>(k: K, v: Prefs[K]): void { setPrefs({ [k]: v } as Partial<Prefs>); }
export function setPrefs(patch: Partial<Prefs>): void {
  Object.assign(touched, patch);
  commit({ ...current, ...patch }, { ...stored.unsent, ...patch });
  void send();
}

let touched: Partial<Prefs> = {};
let reading = false;

export async function startPrefs(): Promise<void> {
  online = true;
  window.addEventListener('online', () => { void send(); });

  document.addEventListener('visibilitychange', () => { if (!document.hidden) void readServer(); });
  await readServer();
}

async function readServer(): Promise<void> {
  if (reading) return;
  reading = true;
  try { await readOnce(); } finally { reading = false; }
}
async function readOnce(): Promise<void> {
  touched = {};
  let theirs: Prefs;
  try {
    const res = await fetch('/api/prefs');
    if (!res.ok) return;
    theirs = { ...DEFAULT_PREFS, ...cleanPrefs((await res.json()).prefs) };
  } catch { return; }

  const mine = stored.took ? {} : Object.fromEntries(Object.entries(oldSettings()).filter(([k, v]) => theirs[k as PrefKey] === DEFAULT_PREFS[k as PrefKey] && v !== theirs[k as PrefKey]));
  const unsent = { ...mine, ...stored.unsent } as Partial<Prefs>;
  commit({ ...theirs, ...touched, ...unsent }, unsent, true);
  void send();
}

const dark = () => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)').matches : true);

export const SPEED_MS: Record<Prefs['board.speed'], number> = { off: 0, fast: 120, normal: 200, slow: 400 } as Record<string, number>;

const PIECES = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' } as const;

function pieceCss(set: string): string {
  return Object.entries(PIECES).flatMap(([l, name]) => [['w', 'white'], ['b', 'black']].map(([c, color]) =>
    `html[data-pieces="${set}"] .cg-wrap piece.${name}.${color}{background-image:url("/pieces/${set}/${c}${l}.svg")}`)).join('\n');
}

let pocket = false;

export function applyPocketSettings(): void { pocket = true; applySettings(); }

export function applySettings(): void {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  if (pocket) { el.dataset.theme = 'dark'; return; }
  const theme = current['appearance.theme'] === 'system' ? (dark() ? 'dark' : 'light') : current['appearance.theme'];
  el.dataset.theme = theme;
  el.dataset.board = current['board.theme'];
  el.dataset.lastmove = current['board.lastMove'] ? 'on' : 'off';
  el.style.setProperty('--ts', String(current['appearance.text'] / 100));
  const set = current['board.pieces'];
  el.dataset.pieces = set;
  let css = document.getElementById('piece-set');
  if (set === 'cburnett') css?.remove();
  else if (css?.dataset.set !== set) {
    if (!css) { css = document.createElement('style'); css.id = 'piece-set'; document.head.append(css); }
    css.dataset.set = set;
    css.textContent = pieceCss(set);
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(el).getPropertyValue('--bg').trim() || 'black');
}
if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applySettings());

export const bottomSide = (mine: 'white' | 'black'): 'white' | 'black' => (current['board.mySide'] ? mine : 'white');

export function viewSide(mine: 'white' | 'black', turned = false): 'white' | 'black' {
  const side = bottomSide(mine);
  return turned ? (side === 'white' ? 'black' : 'white') : side;
}

const FIGURE: Record<string, string> = { K: '\u2654', Q: '\u2655', R: '\u2656', B: '\u2657', N: '\u2658' };

export function moveName(text: string): string {
  return current['board.notation'] === 'figures' ? text.replace(/(?<![A-Za-z])[KQRBN](?=[a-h]?[1-8]?x?[a-h][1-8])|(?<==)[QRBN]/g, (l) => FIGURE[l]) : text;
}

export interface Settings { theme: 'dark' | 'light' | 'system'; sound: boolean; boardCoords: boolean }
export const getSettings = (): Settings => ({ theme: current['appearance.theme'] as Settings['theme'], sound: current['board.sound'], boardCoords: current['board.coords'] });
