import { spawn, type ChildProcess } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { db, DATA_DIR } from '../db/index';
import { REPO_ROOT } from '../db/paths';
import { indexRefused } from '../model/puzzleIndex';
import type { Feature } from './loader';

let timer: ReturnType<typeof setTimeout> | null = null;
let child: ChildProcess | null = null;
const START_MS = Number(process.env.CHESSLAB_INDEX_BUILD_MS || 60_000);

function build(): void {
  const why = indexRefused();
  if (!why || child) return;
  if (!(db.prepare('SELECT 1 FROM puzzles LIMIT 1').get())) return;
  console.log(`[puzzle index] building: ${why}`);
  child = spawn(process.execPath, ['--import', 'tsx', path.join(REPO_ROOT, 'scripts/build_puzzle_index.ts')], {
    cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CHESSLAB_DATA_DIR: DATA_DIR },
  });
  try { if (child.pid) os.setPriority(child.pid, 15); } catch {  }
  let said = '';
  child.stdout?.on('data', (b) => { said = String(b).trim().split('\n').pop() ?? said; });
  child.stderr?.on('data', (b) => { said = String(b).trim().split('\n').pop() ?? said; });
  child.on('error', (e) => { child = null; console.error('[puzzle index]', e.message); });
  child.on('exit', (code) => { child = null; console[code ? 'error' : 'log'](`[puzzle index] ${code ? `not built (${code}): ` : ''}${said}`); });
}

export default {
  name: 'puzzle-index',
  boot() {
    if (process.env.CHESSLAB_INDEX_BUILD === '0') return;
    timer = setTimeout(build, START_MS);
    timer.unref();
  },
  stop() { if (timer) clearTimeout(timer); child?.kill(); },
} satisfies Feature;
