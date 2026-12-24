import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const REPO_ROOT = path.resolve(__dirname, '../..');

export const REPO_DATA_DIR = path.join(REPO_ROOT, 'data');

export const LIVE_CHECKOUT = path.join(os.homedir(), 'chesslab');
export const DEFAULT_LIVE_DB = path.join(LIVE_CHECKOUT, 'data', 'chesslab.db');

export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = (env.CHESSLAB_DATA_DIR ?? '').trim();
  return override ? path.resolve(override) : REPO_DATA_DIR;
}

export function realish(p: string): string {
  let cur = path.resolve(p);
  const tail: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(cur), ...tail);
    } catch {
      const up = path.dirname(cur);
      if (up === cur) return path.join(cur, ...tail);
      tail.unshift(path.basename(cur));
      cur = up;
    }
  }
}

function sameFile(a: string, b: string): boolean {
  if (realish(a) === realish(b)) return true;
  try {
    const sa = fs.statSync(a);
    const sb = fs.statSync(b);
    return sa.ino === sb.ino && sa.dev === sb.dev;
  } catch {
    return false;
  }
}

export class DbGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DbGuardError';
  }
}

export interface DbGuardInput {

  dbPath?: string;
  env?: NodeJS.ProcessEnv;

  checkout?: string;

  liveCheckout?: string;
}

export function liveDbPaths(env: NodeJS.ProcessEnv = process.env, liveCheckout: string = LIVE_CHECKOUT): string[] {
  const out = [path.join(liveCheckout, 'data', 'chesslab.db')];
  const extra = (env.CHESSLAB_LIVE_DB ?? '').trim();
  if (extra) out.push(path.resolve(extra));
  return out;
}

export function assertDbAllowed(input: DbGuardInput = {}): void {
  const env = input.env ?? process.env;
  const dbPath = input.dbPath ?? DB_PATH;
  const checkout = input.checkout ?? REPO_ROOT;
  const liveCheckout = input.liveCheckout ?? LIVE_CHECKOUT;

  const foreign = realish(checkout) !== realish(liveCheckout);
  const live = liveDbPaths(env, liveCheckout).some((l) => sameFile(dbPath, l));

  if (live && foreign) {
    throw new DbGuardError(
      `[db guard] ${dbPath} is the live ChessLab database and this code runs from ${checkout}, not ${liveCheckout}. ` +
      'A worktree or copy can never open live data. Point CHESSLAB_DATA_DIR at a scratch directory or use a fixture (npx tsx scripts/make_fixture_db.ts).',
    );
  }
  if (live && env.CHESSLAB_FORBID_LIVE === '1') {
    throw new DbGuardError(
      `[db guard] ${dbPath} is the live ChessLab database and CHESSLAB_FORBID_LIVE=1 is set (tests set it). ` +
      'Point CHESSLAB_DATA_DIR at a scratch directory.',
    );
  }
  const explicitDir = (env.CHESSLAB_DATA_DIR ?? '').trim() !== '';
  if (foreign && !explicitDir && env.CHESSLAB_ALLOW_CREATE !== '1' && !fs.existsSync(dbPath)) {
    throw new DbGuardError(
      `[db guard] no database at ${dbPath}, and this checkout (${checkout}) is not ${liveCheckout}. ` +
      'Refusing to create an empty one silently. Set CHESSLAB_DATA_DIR to a scratch or fixture directory, or CHESSLAB_ALLOW_CREATE=1 if an empty database here is what you want.',
    );
  }
}

function assertDataDirAllowed(dataDir: string): void {
  if (realish(REPO_ROOT) === realish(LIVE_CHECKOUT)) return;
  if (realish(dataDir) === realish(path.join(LIVE_CHECKOUT, 'data'))) {
    throw new DbGuardError(
      `[db guard] CHESSLAB_DATA_DIR resolves to the live data directory (${dataDir}) but this code runs from ${REPO_ROOT}. ` +
      'A worktree or copy can never use live data.',
    );
  }
}

export const DATA_DIR = resolveDataDir();
assertDataDirAllowed(DATA_DIR);
if (DATA_DIR !== REPO_DATA_DIR) fs.mkdirSync(DATA_DIR, { recursive: true });

export const DB_PATH = path.join(DATA_DIR, 'chesslab.db');
