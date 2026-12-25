import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { TbResult } from './types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');

const PYTHON = process.env.CHESSLAB_PYTHON || path.join(REPO, '.venv/bin/python');
const SYZYGY = process.env.CHESSLAB_SYZYGY || path.join(REPO, 'data/syzygy');
const WORKER = path.join(__dirname, 'worker.py');

const PROBE_TIMEOUT = 10_000;
const RETRY_AFTER = 60_000;

export interface LocalStatus {
  enabled: boolean;
  ready: boolean;
  tables: number;
  maxMen: number;
  error: string | null;
  probes: number;
  failures: number;
}

let proc: ChildProcessWithoutNullStreams | null = null;
let readyP: Promise<boolean> | null = null;
let disabledUntil = 0;
let seq = 0;
const pending = new Map<number, { resolve: (r: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
const st: LocalStatus = { enabled: false, ready: false, tables: 0, maxMen: 0, error: null, probes: 0, failures: 0 };

function installed(): { ok: boolean; why: string | null } {
  if (!fs.existsSync(PYTHON)) return { ok: false, why: `python not found at ${PYTHON} (set CHESSLAB_PYTHON)` };
  if (!fs.existsSync(WORKER)) return { ok: false, why: `worker.py missing at ${WORKER}` };
  if (!fs.existsSync(SYZYGY)) return { ok: false, why: `no syzygy dir at ${SYZYGY} (run: npm run tb:fetch)` };
  try {
    if (!fs.readdirSync(SYZYGY).some((f) => f.endsWith('.rtbw'))) return { ok: false, why: `no .rtbw tables in ${SYZYGY} (run: npm run tb:fetch)` };
  } catch (e) { return { ok: false, why: `syzygy dir unreadable: ${(e as Error).message}` }; }
  return { ok: true, why: null };
}

function die(reason: string, who?: ChildProcessWithoutNullStreams) {
  if (!proc || (who && who !== proc)) return;
  st.ready = false;
  st.error = reason;
  const p = proc;
  proc = null;
  readyP = null;
  disabledUntil = Date.now() + RETRY_AFTER;
  for (const [, w] of pending) { clearTimeout(w.timer); w.reject(new Error(reason)); }
  pending.clear();
  try { p.kill('SIGKILL'); } catch {  }
  console.warn(`[syzygy] local prober down: ${reason} — Stockfish has to do`);
}

function start(): Promise<boolean> {
  if (readyP) return readyP;
  const inst = installed();
  st.enabled = inst.ok;
  if (!inst.ok) {
    if (st.error !== inst.why) console.warn(`[syzygy] local prober unavailable: ${inst.why}`);
    st.error = inst.why;
    disabledUntil = Date.now() + RETRY_AFTER;
    return Promise.resolve(false);
  }
  readyP = new Promise<boolean>((resolve) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(PYTHON, [WORKER], { env: { ...process.env, CHESSLAB_SYZYGY: SYZYGY, PYTHONUNBUFFERED: '1' } });
    } catch (e) {
      st.error = `spawn failed: ${(e as Error).message}`;
      console.warn(`[syzygy] ${st.error}`);
      disabledUntil = Date.now() + RETRY_AFTER;
      readyP = null;
      return resolve(false);
    }
    proc = child;
    let buf = '';
    let handshaked = false;
    const boot = setTimeout(() => { if (!handshaked) { die('handshake timed out', child); resolve(false); } }, 30_000);

    child.on('error', (e) => { clearTimeout(boot); die(`spawn/error: ${e.message}`, child); resolve(false); });
    child.on('exit', (code, sig) => { clearTimeout(boot); die(`worker exited (code ${code}, signal ${sig})`, child); resolve(false); });
    child.stdin.on('error', () => die('stdin error', child));
    child.stderr.on('data', (d: Buffer) => console.warn(`[syzygy] worker stderr: ${d.toString().trim().slice(0, 400)}`));
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg: any;
        try { msg = JSON.parse(line); } catch { console.warn(`[syzygy] unparseable worker line: ${line.slice(0, 200)}`); continue; }
        if (!handshaked && msg.ready !== undefined) {
          handshaked = true;
          clearTimeout(boot);
          if (!msg.ready) { die(String(msg.error || 'worker refused to start'), child); return resolve(false); }
          st.ready = true; st.error = null; st.tables = msg.tables | 0; st.maxMen = msg.maxMen | 0;
          console.log(`[syzygy] local prober ready — ${st.tables} tables, up to ${st.maxMen}-man, ${SYZYGY}`);
          return resolve(true);
        }
        const w = pending.get(msg.id);
        if (!w) continue;
        pending.delete(msg.id);
        clearTimeout(w.timer);
        if (msg.ok) { st.probes++; w.resolve(msg.result); }
        else { st.failures++; w.reject(new Error(String(msg.error || 'probe failed'))); }
      }
    });
  });
  return readyP;
}

export async function askLocal<T>(q: Record<string, unknown>): Promise<T | null> {
  if (Date.now() < disabledUntil && !st.ready) return null;
  if (!(await start()) || !proc) return null;
  const id = ++seq;
  const child = proc;
  return new Promise<T | null>((resolve) => {
    const timer = setTimeout(() => { pending.delete(id); die('probe timed out', child); resolve(null); }, PROBE_TIMEOUT);
    pending.set(id, {
      resolve: (r) => resolve(r as T),

      reject: () => resolve(null),
      timer,
    });
    try { child.stdin.write(JSON.stringify({ ...q, id }) + '\n'); }
    catch (e) { clearTimeout(timer); pending.delete(id); die(`write failed: ${(e as Error).message}`, child); resolve(null); }
  });
}
export const probeLocal = (fen: string): Promise<TbResult | null> => askLocal<TbResult>({ fen });

export function localStatus(): LocalStatus {
  if (!st.ready && Date.now() >= disabledUntil) { const i = installed(); st.enabled = i.ok; if (!i.ok) st.error = i.why; }
  return { ...st };
}

export function syzygyOptions(): Record<string, string> {
  try { return fs.readdirSync(SYZYGY).some((f) => f.endsWith('.rtbw')) ? { SyzygyPath: SYZYGY } : {}; }
  catch { return {}; }
}

export function warmLocal(): void { start().catch(() => {}); }

export function shutdownLocalTablebase(): void { if (proc) { const p = proc; proc = null; readyP = null; st.ready = false; try { p.kill('SIGKILL'); } catch {  } } }
