import { spawn, type ChildProcess } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR, REPO_ROOT } from '../db/paths';
import { masters } from '../masters/index';
import { findIndex } from '../masters/indexFile';
import { haveMasters, stopMasters } from '../masters/client';
import type { Feature } from './loader';

let timer: ReturnType<typeof setTimeout> | null = null, child: ChildProcess | null = null;
const START_MS = Number(process.env.CHESSLAB_INDEX_BUILD_MS || 120_000);
export const indexBuilding = (): boolean => child !== null;

function build(): void {
  const m = haveMasters() ? masters() : null, at = m && findIndex(m);
  if (!at || 'file' in at || child) return;
  console.log(`[master games] making the index: ${at.why}`);
  child = spawn(process.execPath, ['--import', 'tsx', path.join(REPO_ROOT, 'scripts/build_masters_index.ts')], {
    cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CHESSLAB_DATA_DIR: DATA_DIR },
  });
  try { if (child.pid) os.setPriority(child.pid, 15); } catch {  }
  let said = '';
  const hear = (b: Buffer) => { said = String(b).trim().split('\n').pop() ?? said; };
  child.stdout?.on('data', hear); child.stderr?.on('data', hear);
  child.on('error', (e) => { child = null; console.error('[master games]', e.message); });

  child.on('exit', (code) => { child = null; stopMasters(); console[code ? 'error' : 'log'](`[master games] ${code ? `no index (${code}): ` : ''}${said}`); });
}

export default {
  name: 'masters',
  boot() {
    if (process.env.CHESSLAB_INDEX_BUILD === '0' || !haveMasters()) return;
    timer = setTimeout(build, START_MS);
    timer.unref();
  },
  stop() { if (timer) clearTimeout(timer); child?.kill(); stopMasters(); },
} satisfies Feature;
