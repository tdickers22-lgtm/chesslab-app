import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { forVoice } from '../../shared/speech';

export const VOICE_DIR = process.env.CHESSLAB_VOICE_DIR ?? path.join(homedir(), 'Library/Application Support/ChessLab/Voice');
const workerFile = fileURLToPath(new URL('./speaker.py', import.meta.url));
const timeoutMs = 20_000;
type Ticket = { resolve: (audio: Buffer) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> };
type Worker = {
  child: ChildProcessWithoutNullStreams;
  ready: Promise<void>;
  pending: Map<number, Ticket>;
  idle?: ReturnType<typeof setTimeout>;
};
let worker: Worker | undefined;
let nextId = 0;
const cache = new Map<string, Buffer>();
const inFlight = new Map<string, Promise<Buffer>>();

function open(): Worker {
  if (worker) return worker;
  const child = spawn(path.join(VOICE_DIR, 'kokoro-env/bin/python'), ['-I', '-u', workerFile, VOICE_DIR], {
    env: { ...process.env, OMP_NUM_THREADS: '2', OPENBLAS_NUM_THREADS: '1' },
  });
  let ready!: () => void;
  let failStart!: (error: Error) => void;
  const opened: Worker = {
    child,
    pending: new Map(),
    ready: new Promise<void>((resolve, reject) => { ready = resolve; failStart = reject; }),
  };
  worker = opened;
  const startup = setTimeout(() => child.kill(), timeoutMs);
  const cleanup = (error: Error) => {
    clearTimeout(startup);
    clearTimeout(opened.idle);
    if (worker === opened) worker = undefined;
    failStart(error);
    for (const ticket of opened.pending.values()) {
      clearTimeout(ticket.timer);
      ticket.reject(error);
    }
    opened.pending.clear();
  };
  child.on('error', cleanup);
  child.stdin.on('error', cleanup);
  child.on('exit', () => cleanup(new Error('Local speech worker stopped')));
  child.stderr.on('data', chunk => console.error('[voice-speaker]', String(chunk).trim().slice(0, 700)));
  createInterface({ input: child.stdout }).on('line', line => {
    let reply: { ready?: boolean; id?: number; audio?: string; error?: string };
    try { reply = JSON.parse(line); } catch { return; }
    if (reply.ready) { clearTimeout(startup); ready(); return; }
    const ticket = opened.pending.get(reply.id ?? -1);
    if (!ticket) return;
    clearTimeout(ticket.timer);
    opened.pending.delete(reply.id!);
    if (!opened.pending.size) {
      opened.idle = setTimeout(() => child.kill(), 10 * 60_000);
      opened.idle.unref();
    }
    if (reply.audio) ticket.resolve(Buffer.from(reply.audio, 'base64'));
    else ticket.reject(new Error(reply.error ?? 'Local speech failed'));
  });
  return opened;
}

async function synthesize(text: string): Promise<Buffer> {
  const active = open();
  await active.ready;
  if (active.pending.size >= 4) throw new Error('Local speech worker is busy');
  clearTimeout(active.idle);
  const id = ++nextId;
  return new Promise<Buffer>((resolve, reject) => {
    const timer = setTimeout(() => active.child.kill(), timeoutMs);
    active.pending.set(id, { resolve, reject, timer });
    active.child.stdin.write(JSON.stringify({ id, text }) + '\n');
  });
}

export function speechAudio(text: string): Promise<Buffer> {
  const spoken = forVoice(text);
  const audio = cache.get(spoken);
  if (audio) return Promise.resolve(audio);
  const existing = inFlight.get(spoken);
  if (existing) return existing;
  if (inFlight.size >= 6) return Promise.reject(new Error('Local speech worker is busy'));
  const pending = synthesize(spoken).then(wav => {

    if (cache.size >= 64) cache.delete(cache.keys().next().value!);
    cache.set(spoken, wav);
    return wav;
  }).finally(() => inFlight.delete(spoken));
  inFlight.set(spoken, pending);
  return pending;
}
