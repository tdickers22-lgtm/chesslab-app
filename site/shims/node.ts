import { EventEmitter } from './events';
import { Buffer } from 'buffer';

export const homedir = () => '/home', tmpdir = () => '/tmp', loadavg = () => [0, 0, 0], hostname = () => 'browser', platform = () => 'browser', arch = () => 'wasm', totalmem = () => 4e9, freemem = () => 2e9, setPriority = () => {}, networkInterfaces = () => ({}), release = () => '';
export const cpus = () => Array.from({ length: navigator.hardwareConcurrency || 4 }, () => ({ model: '', speed: 0 }));
export const constants = { signals: {} }, EOL = '\n';

export const fileURLToPath = (u: string | URL) => decodeURIComponent(new URL(u).pathname);
export const pathToFileURL = (p: string) => new URL(`file://${encodeURI(p)}`);
export const URL_ = URL;

export const promisify = (f: any) => (...a: any[]) => new Promise((ok, no) => f(...a, (e: any, v: any) => (e ? no(e) : ok(v))));
export const inspect = (v: unknown) => { try { return JSON.stringify(v); } catch { return String(v); } };
export const types = {};

export const gunzipSync = (b: Uint8Array) => Buffer.from(b);
export const gzipSync = gunzipSync;

export let app: any = null;
export const createServer = (a: any) => { app = a; const s: any = new EventEmitter(); s.listen = (...x: any[]) => { const cb = x.find((y) => typeof y === 'function'); queueMicrotask(() => { cb?.(); s.emit('listening'); }); return s; }; s.close = (cb?: any) => { cb?.(); return s; }; s.address = () => ({ port: 0, address: '' }); s.closeAllConnections = () => {}; return s; };
export const request = () => { throw new Error('no sockets in a browser'); };

export let sockets: any = null;
export class WebSocketServer extends EventEmitter { clients = new Set<any>(); constructor() { super(); sockets = this; } close(cb?: any) { cb?.(); } }
export class WebSocket extends EventEmitter {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3; OPEN = 1; readyState = 1;
  constructor(private out: { send(d: string): void; close(code?: number, why?: string): void } = { send() {}, close() {} }) { super(); }
  send(d: any, cb?: any) { if (this.readyState === 1) this.out.send(String(d)); cb?.(); }
  close(code?: number, why?: string) { if (this.readyState !== 1) return; this.readyState = 3; this.out.close(code, why); this.emit('close', code ?? 1005, Buffer.from(why ?? '')); }
  terminate() { this.close(); } ping() {}
}

export const parentPort = null, isMainThread = true, workerData = null;
export class Worker extends EventEmitter { constructor() { super(); queueMicrotask(() => this.emit('error', new Error('not part of the website'))); } postMessage() {} terminate() { return Promise.resolve(0); } unref() {} ref() {} }
export const createInterface = () => new EventEmitter();

export const isIP = () => 0, lookup = (_h: string, cb: any) => cb(null, '127.0.0.1', 4);
export { EventEmitter };
const all: any = { homedir, tmpdir, loadavg, hostname, platform, arch, totalmem, freemem, setPriority, networkInterfaces, release, cpus, constants, EOL, fileURLToPath, pathToFileURL, URL, promisify, inspect, types, gunzipSync, gzipSync, createServer, request, WebSocketServer, WebSocket, Worker, parentPort, createInterface, isIP, lookup, EventEmitter };
export default all;
