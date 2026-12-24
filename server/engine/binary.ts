import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PUBLISHED_ENGINE = path.join(os.homedir(), '.chesslab-engines/sf18/bin/stockfish');
const VERSION = /^Stockfish 18 /;

function starts(bin: string): boolean {
  try {
    fs.accessSync(bin, fs.constants.X_OK);
    const r = spawnSync(bin, [], { input: 'quit\n', encoding: 'utf8', timeout: 10_000 });
    return !r.error && r.status === 0 && VERSION.test(r.stdout);
  } catch { return false; }
}

export function chooseEngine(env: { STOCKFISH_PATH?: string }, published = PUBLISHED_ENGINE): string {
  return env.STOCKFISH_PATH || (starts(published) ? published : 'stockfish');
}

let memo: string | null = null;

export function engineBinary(): string { return (memo ??= chooseEngine(process.env)); }

export function engineBinaryPath(): string {
  const bin = engineBinary();
  return path.isAbsolute(bin) || bin.includes('/') ? path.resolve(bin) : spawnSync('which', [bin], { encoding: 'utf8' }).stdout.trim();
}
