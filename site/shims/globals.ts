import './als';
import { Buffer } from 'buffer';
import { EventEmitter } from './events';
const g = globalThis as any;
g.global = g; g.Buffer = Buffer;
const p: any = new EventEmitter();

const cores = navigator.hardwareConcurrency || 4, phone = /iPhone|iPod|Android/i.test(navigator.userAgent);
const burst = phone ? Math.min(2, Math.max(1, cores >> 1)) : cores >= 8 ? 4 : cores >= 6 ? 3 : cores >= 4 ? 2 : 1;
const engines = { CHESSLAB_BURST: String(burst), CHESSLAB_LIVE_THREADS: '1', ENGINE_SHARED_THREADS: '1', ENGINE_SHARED_SIZE: phone || cores < 6 ? '1' : '2', ENGINE_ANALYSIS_SIZE: phone || cores < 6 ? '1' : '2', ENGINE_HASH: phone ? '32' : '96' };
Object.assign(p, { env: { ...engines, NODE_ENV: 'production', CHESSLAB_EDITION: 'web', CHESSLAB_DATA_DIR: '/data', CHESSLAB_ALLOW_CREATE: '1', STOCKFISH_PATH: '/engine/stockfish', CHESSLAB_INDEX_BUILD: '0', CHESSLAB_IPR: '0', BACKUP_KEEP: '2', HOME: '/home', PATH: '' }, platform: 'browser', arch: 'wasm', pid: 1, version: 'v24.0.0', versions: { node: '24.0.0' }, argv: ['chesslab'], execArgv: [], execPath: '/app/node', exitCode: 0, stdout: { write: (s: string) => { console.log(String(s).trimEnd()); return true; } }, stderr: { write: (s: string) => { console.error(String(s).trimEnd()); return true; } }, cwd: () => '/app', uptime: () => performance.now() / 1000, hrtime: Object.assign(() => { const t = performance.now(); return [Math.floor(t / 1000), (t % 1000) * 1e6]; }, { bigint: () => BigInt(Math.round(performance.now() * 1e6)) }), nextTick: (f: any, ...a: any[]) => queueMicrotask(() => f(...a)), memoryUsage: () => ({ rss: 0, heapUsed: 0, heapTotal: 0, external: 0 }), kill: () => { throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' }); }, exit: (n: number) => { p.onExit?.(n); throw new Error(`the server stopped (${n})`); } });
g.process = p;
g.setImmediate ??= (f: any, ...a: any[]) => setTimeout(f, 0, ...a);

for (const k of ['unref', 'ref', 'hasRef', 'refresh']) if (!(k in Number.prototype)) Object.defineProperty(Number.prototype, k, { value() { return this; }, enumerable: false });
