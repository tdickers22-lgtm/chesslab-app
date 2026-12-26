import { Buffer } from 'buffer';
import { EventEmitter } from './events';
const ENGINE = '/engine/stockfish';
let url = { js: '', wasm: '' };
export function engineAt(js: string, wasm: string): void { url = { js, wasm }; }
let pid = 100;
class Child extends EventEmitter {
  pid = ++pid; stdout: any = new EventEmitter(); stderr: any = new EventEmitter(); stdin: any = new EventEmitter(); exitCode: number | null = null; killed = false; private w: Worker | null = null; private left = '';
  constructor(cmd: string) {
    super();
    this.stdout.setEncoding = this.stderr.setEncoding = () => {};
    if (cmd !== ENGINE) { this.stdin.write = () => false; this.stdin.end = () => {}; queueMicrotask(() => this.emit('error', Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: 'ENOENT', path: cmd }))); return; }
    const w = (this.w = new Worker(`${url.js}#${encodeURIComponent(url.wasm)}`));
    w.onmessage = (e) => this.stdout.emit('data', Buffer.from(`${e.data}\n`));
    w.onerror = (e) => { e.preventDefault(); this.emit('error', new Error(e.message || 'the engine stopped')); };
    this.stdin.write = (s: string) => { this.left += s; const l = this.left.split('\n'); this.left = l.pop()!; for (const x of l) { if (x === 'quit') { this.kill(); return true; } if (x) w.postMessage(x); } return true; };
    this.stdin.end = () => {};
  }
  kill(): boolean { if (this.killed) return false; this.killed = true; this.w?.terminate(); this.exitCode = 0; queueMicrotask(() => { this.emit('exit', null, 'SIGKILL'); this.emit('close', null, 'SIGKILL'); }); return true; }
  unref(): void {} ref(): void {}
}
export type ChildProcess = Child;
export type ChildProcessWithoutNullStreams = Child;
export const spawn = (cmd: string): Child => new Child(cmd);
const none = (cmd: string) => Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: 'ENOENT' });
export const spawnSync = (cmd: string) => (cmd === ENGINE ? { status: 0, stdout: 'Stockfish 18 browser\n', stderr: '', error: undefined } : { status: null, stdout: '', stderr: '', error: none(cmd) });
export const execFileSync = (cmd: string): never => { throw none(cmd); };
export const execSync = execFileSync;
export const execFile = (cmd: string, ...a: any[]) => { const cb = a.find((x) => typeof x === 'function'); queueMicrotask(() => cb?.(none(cmd), '', '')); return new EventEmitter(); };
export const exec = execFile;
export default { spawn, spawnSync, execFileSync, execSync, execFile, exec };
