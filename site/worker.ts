import './shims/globals';
import './net';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import Database, { useSqlite } from './shims/sqlite';
import { mount, persistWith, sizesFrom } from './shims/fs';
import { engineAt } from './shims/child_process';
import * as node from './shims/node';
import { Buffer } from 'buffer';
import type { RawRequest } from './shims/express';
import { needsPuzzles, puzzlesIn } from './puzzles';

type Ask = { t: 'req'; id: number; r: RawRequest } | { t: 'gone'; id: number } | { t: 'ws'; id: number; url: string } | { t: 'ws-in'; id: number; d: string } | { t: 'ws-end'; id: number };
type Answer = { t: string; id?: number; [k: string]: unknown };
type Say = (m: Answer, move?: Transferable[]) => void;
type Wire = { to: 'owner'; from: string; m: Ask | { t: 'hello' } } | { to: string; m: Answer } | { to: 'all'; m: Answer };
const page: Say = (m, move = []) => (self as any).postMessage(m, move);
const me = Array.from(crypto.getRandomValues(new Uint8Array(8)), (x) => x.toString(16)).join('');
const wire = new BroadcastChannel('chesslab');
let role: 'none' | 'owner' | 'guest' = 'none', ready = false, forgets = false;
const waiting: Array<[string, Ask, Say]> = [];

async function storage(sqlite3: any): Promise<any> {
  try { await navigator.storage.getDirectory(); } catch { return null; }
  for (let i = 0; ; i++) {
    try { return await sqlite3.installOpfsSAHPoolVfs({ name: 'chesslab', directory: '/chesslab', initialCapacity: 16, forceReinitIfPreviouslyFailed: true }); } catch (e: any) {
      if (!/NoModificationAllowed|InvalidState/.test(String(e?.name) + String(e?.message)) && !/access handle/i.test(String(e?.message))) { console.warn('[site] no private storage:', e); return null; }
      if (i >= 40) throw new Error('busy');
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}

async function start(dir: string): Promise<void> {
  const step = (what: string) => page({ t: 'step', what, ms: Math.round(performance.now()) });
  const files = fetch(`${dir}files.json`).then((r) => { if (!r.ok) throw new Error(`files.json: ${r.status}`); return r.json() as Promise<Record<string, string>>; });
  files.catch(() => {  });
  const sqlite3: any = await (sqlite3InitModule as any)({ locateFile: (f: string) => `${dir}${f}`, print: () => {}, printErr: () => {} });
  const pool = await storage(sqlite3);
  useSqlite(sqlite3, pool);
  if (!pool) { forgets = true; page({ t: 'forgets' }); }
  step('database');
  const packed = await files;
  mount(Object.fromEntries(Object.entries(packed).map(([p, b]) => (p.endsWith('.b64') ? [p.slice(0, -4), Buffer.from(b, 'base64')] : [p, Buffer.from(b, 'utf8')]) as [string, Uint8Array])));

  const kept = new Database('/keep.db');
  kept.exec('CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, data BLOB NOT NULL); CREATE TABLE IF NOT EXISTS sizes(path TEXT PRIMARY KEY, size INTEGER NOT NULL, at INTEGER NOT NULL)');
  mount(Object.fromEntries((kept.prepare('SELECT path, data FROM files').all() as Array<{ path: string; data: Uint8Array }>).map((r) => [r.path, r.data])));
  const put = kept.prepare('INSERT INTO files VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data'), del = kept.prepare('DELETE FROM files WHERE path = ?');
  persistWith({ put: (p, b) => { if (b) put.run(p, b); else del.run(p); } });
  const sizeOf = kept.prepare('SELECT size, at FROM sizes WHERE path = ?'), setSize = kept.prepare('INSERT INTO sizes VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET size = excluded.size, at = excluded.at'), noSize = kept.prepare('DELETE FROM sizes WHERE path = ?');
  sizesFrom({ get: (p) => sizeOf.get(p), set: (p, size) => { if (size === null) noSize.run(p); else setSize.run(p, size, Date.now()); } });
  engineAt(`${dir}stockfish.js`, `${dir}stockfish.wasm`);

  (process as any).onExit = () => { ready = false; wire.postMessage({ to: 'all', m: { t: 'restart' } } satisfies Wire); page({ t: 'restart' }); };
  await import('chesslab-server');
  step('server');
  ready = true;
  page({ t: 'ready' });
  wire.postMessage({ to: 'all', m: { t: 'here', ready, owner: me } } satisfies Wire);
  for (const [from, m, say] of waiting.splice(0)) serve(from, m, say);
  void puzzlesIn((left) => page({ t: 'puzzles', left }));
}

const open = new Map<string, { gone(): void }>(), sockets = new Map<string, any>();
function serve(from: string, m: Ask, say: Say): void {
  if (!ready) { waiting.push([from, m, say]); return; }
  const { id } = m, key = `${from}:${id}`;
  if (m.t === 'req') {
    if (forgets && /^\/api\/backup\/(bring|restore)/.test(m.r.url)) {
      say({ t: 'head', id, status: 400, headers: { 'content-type': 'application/json' } }); say({ t: 'chunk', id, b: Buffer.from('{"error":"This is a private window, it keeps nothing. Open ChessLab in a normal window first."}') }); say({ t: 'end', id });
      return;
    }
    const later = needsPuzzles(m.r.url);
    if (later) { void later.then(() => serve(from, m, say)); return; }
    const h = node.app.handle(m.r, {
      head: (status: number, headers: Record<string, string>) => say({ t: 'head', id, status, headers }),
      chunk: (b: Uint8Array) => say({ t: 'chunk', id, b }),
      end: () => { open.delete(key); say({ t: 'end', id }); },
    });
    if (!h.writableEnded) open.set(key, h);
  } else if (m.t === 'gone') { open.get(key)?.gone(); open.delete(key); }
  else if (m.t === 'ws') {
    const ws = new node.WebSocket({ send: (d) => say({ t: 'ws-out', id, d }), close: (code) => { sockets.delete(key); node.sockets.clients.delete(ws); say({ t: 'ws-close', id, code: code ?? 1000 }); } });
    sockets.set(key, ws); node.sockets.clients.add(ws);
    node.sockets.emit('connection', ws, { url: m.url, headers: {}, socket: {} });
  } else if (m.t === 'ws-in') sockets.get(key)?.emit('message', Buffer.from(m.d), false);
  else if (m.t === 'ws-end') hangUp(key);
}
function hangUp(key: string): void {
  const ws = sockets.get(key);
  if (!ws) return;
  sockets.delete(key); node.sockets.clients.delete(ws); ws.readyState = 3; ws.emit('close', 1000, Buffer.alloc(0));
}

const guests = new Set<string>();
function meet(from: string): void {
  if (guests.has(from)) return;
  guests.add(from);
  void navigator.locks?.request(`chesslab-tab-${from}`, () => {
    guests.delete(from);
    for (const [k, h] of open) if (k.startsWith(`${from}:`)) { h.gone(); open.delete(k); }
    for (const k of [...sockets.keys()]) if (k.startsWith(`${from}:`)) hangUp(k);
  });
}

const asked = new Map<number, { m: Ask; begun: boolean; to: string }>(), lines = new Set<number>();
let owner = '', silent: ReturnType<typeof setInterval> | null = null;
function relay(m: Ask): void {
  if (m.t === 'req') asked.set(m.id, { m, begun: false, to: owner });
  else if (m.t === 'gone') asked.delete(m.id);
  else if (m.t === 'ws') { lines.add(m.id); if (!owner) { asked.set(m.id, { m, begun: false, to: '' }); return; } }
  else if (m.t === 'ws-end') lines.delete(m.id);
  if (owner) wire.postMessage({ to: 'owner', from: me, m } satisfies Wire);
}
function heard(m: Answer): void {
  if (m.t === 'here') {
    if (silent && m.ready) { clearInterval(silent); silent = null; }
    page({ t: 'others', awake: true });
    if (!m.ready || m.owner === owner) return;
    owner = String(m.owner);
    page({ t: 'ready' });
    for (const [id, a] of asked) { if (a.to === owner) continue; if (a.begun) continue; a.to = owner; wire.postMessage({ to: 'owner', from: me, m: a.m } satisfies Wire); if (a.m.t === 'ws') asked.delete(id); }
    return;
  }
  const a = m.id === undefined ? undefined : asked.get(m.id);
  if (m.t === 'head' && a) a.begun = true;
  if (m.t === 'end') asked.delete(m.id!);
  if (m.t === 'ws-close') lines.delete(m.id!);
  page(m);
}
function beGuest(): void {
  role = 'guest';
  const hello = () => wire.postMessage({ to: 'owner', from: me, m: { t: 'hello' } } satisfies Wire);
  hello();
  let n = 0;

  silent = setInterval(() => { hello(); if (++n === 5) page({ t: 'others', awake: false }); }, 800);
}

function takeOver(dir: string): void {
  if (silent) clearInterval(silent);
  const was = role;
  role = 'owner';
  if (was === 'guest') {
    page({ t: 'others', awake: true });
    for (const id of lines) page({ t: 'ws-close', id, code: 1012 });
    for (const [id, a] of asked) {
      if (a.m.t === 'req' && !a.begun && (!a.to || a.m.r.method === 'GET')) waiting.push(['me', a.m, page]);
      else if (a.m.t === 'req' && !a.begun) { page({ t: 'head', id, status: 503, headers: { 'content-type': 'application/json' } }); page({ t: 'chunk', id, b: Buffer.from('{"error":"The other tab was closed just now. Try it again."}') }); page({ t: 'end', id }); }
      else page({ t: 'broken', id });
    }
    asked.clear(); lines.clear();
  }
  start(dir).catch((e) => { console.error(e); page({ t: 'failed', why: String(e?.message ?? e) }); });
}

wire.onmessage = ({ data: w }: MessageEvent<Wire>) => {
  if (w.to === 'owner') {
    if (role !== 'owner' || !('from' in w)) return;
    const say: Say = (m) => wire.postMessage({ to: w.from, m } satisfies Wire);
    meet(w.from);
    if (w.m.t === 'hello') say({ t: 'here', ready, owner: me }); else serve(w.from, w.m, say);
  } else if (w.to === me || (w.to === 'all' && role === 'guest')) heard((w as { m: Answer }).m);
};
const always = () => new Promise<void>(() => {  });
async function begin(dir: string): Promise<void> {
  const locks = navigator.locks;
  if (!locks) { takeOver(dir); return; }
  void locks.request(`chesslab-tab-${me}`, always);
  void locks.request('chesslab', { ifAvailable: true }, (l) => {
    if (l) { takeOver(dir); return always(); }
    beGuest();
    void locks.request('chesslab', () => { takeOver(dir); return always(); });
    return undefined;
  });
}
const early: Ask[] = [];
self.onmessage = ({ data: m }: MessageEvent<Ask | { t: 'start'; dir: string }>) => {
  if (m.t === 'start') { void begin(m.dir).then(() => { const go = () => { if (role === 'none') { setTimeout(go, 5); return; } for (const x of early.splice(0)) route(x); }; go(); }); return; }
  if (role === 'none' || early.length) early.push(m); else route(m);
};
function route(m: Ask): void { if (role === 'owner') serve('me', m, page); else relay(m); }
