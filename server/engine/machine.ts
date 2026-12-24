import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const RECORDING_STALE_MS = 4 * 3_600_000;

export interface RecordingInfo { pid: number; ageMs: number }

export function recordingFlagPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.RECORDING_FLAG || path.join(os.homedir(), '.chesslab', 'recording');
}

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {

    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function parseJson<T extends object>(read: () => string): T | null {
  try {
    const v = JSON.parse(read()) as unknown;
    return typeof v === 'object' && v !== null ? (v as T) : null;
  } catch {
    return null;
  }
}

export function readRecording(
  flagPath: string = recordingFlagPath(),
  now: number = Date.now(),
  isAlive: (pid: number) => boolean = pidAlive,
): RecordingInfo | null {
  let text: string;
  let mtimeMs: number;
  try {
    text = fs.readFileSync(flagPath, 'utf8');
    mtimeMs = fs.statSync(flagPath).mtimeMs;
  } catch {
    return null;
  }
  const info = parseJson<{ pid?: unknown; startedAt?: unknown }>(() => text);
  const started = Date.parse(String(info?.startedAt ?? '')) || mtimeMs;
  const ageMs = now - started;
  const pid = Number(info?.pid) || 0;
  if (pid && !isAlive(pid)) return null;
  if (ageMs > RECORDING_STALE_MS) return null;
  return { pid, ageMs: Math.max(0, ageMs) };
}

export function idleCores(before: readonly os.CpuInfo[], after: readonly os.CpuInfo[]): number {
  let idle = 0;
  after.forEach((c, i) => {
    const b = before[i];
    if (!b) return;
    const total = (t: os.CpuInfo['times']) => t.user + t.nice + t.sys + t.idle + t.irq;
    const span = total(c.times) - total(b.times);

    idle += span > 0 ? Math.max(0, c.times.idle - b.times.idle) / span : 1;
  });
  return idle;
}

export async function freeCores(ms = 60): Promise<number> {
  const before = os.cpus();
  await new Promise<void>((r) => setTimeout(r, ms));
  return idleCores(before, os.cpus());
}

export function userIdleMs(): Promise<number> {
  return new Promise((resolve, reject) => {
    execFile('/usr/sbin/ioreg', ['-r', '-c', 'IOHIDSystem', '-d', '1'], { timeout: 3000 }, (err, out) => {
      const ms = parseIdle(String(out ?? ''));
      if (err || ms === null) reject(err ?? new Error('no idle time')); else resolve(ms);
    });
  });
}
export function parseIdle(ioreg: string): number | null {
  const ns = ioreg.match(/"HIDIdleTime"\s*=\s*(\d+)/)?.[1];
  return ns === undefined ? null : Number(ns) / 1e6;
}

export interface Battery { percent: number; charging: boolean }
let battery: { at: number; value: Battery | null } | null = null;

export function batteryState(now = Date.now()): Battery | null {
  if (process.env.CHESSLAB_BATTERY === '0') return null;
  if (battery && now - battery.at < 30_000) return battery.value;
  let value: Battery | null = null;
  try { value = parseBattery(execFileSync('/usr/bin/pmset', ['-g', 'batt'], { encoding: 'utf8', timeout: 2000 })); } catch {  }
  battery = { at: now, value };
  return value;
}
export function parseBattery(pmset: string): Battery | null {
  const m = pmset.match(/(\d+)%;\s*([^;]+);/);
  return m ? { percent: Number(m[1]), charging: !/discharging|not charging/i.test(m[2]) } : null;
}
