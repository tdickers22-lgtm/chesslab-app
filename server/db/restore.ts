import fs from 'fs';
import path from 'path';
import { DATA_DIR, DB_PATH } from './paths';

export const LIVE_DB = DB_PATH;
export const STAGE_PATH = path.join(DATA_DIR, 'chesslab.db.pending-restore');
export const MARKER_PATH = path.join(DATA_DIR, 'chesslab.restore.json');

export function pendingRestore(): { file: string; at: number } | null {
  try {
    if (!fs.existsSync(MARKER_PATH) || !fs.existsSync(STAGE_PATH)) return null;
    const m = JSON.parse(fs.readFileSync(MARKER_PATH, 'utf8'));
    return { file: m.file, at: m.at };
  } catch {
    return null;
  }
}

export function applyStagedRestore(): boolean {
  const pending = pendingRestore();
  if (!pending) return false;

  try {
    console.log('[backup] applying staged restore from', pending.file);
    fs.copyFileSync(STAGE_PATH, `${LIVE_DB}.swap`);
    fs.renameSync(`${LIVE_DB}.swap`, LIVE_DB);
    for (const side of ['-wal', '-shm']) {
      try {
        fs.rmSync(LIVE_DB + side, { force: true });
      } catch {

      }
    }
    fs.rmSync(STAGE_PATH, { force: true });
    fs.rmSync(MARKER_PATH, { force: true });
    console.log('[backup] restore applied');
    return true;
  } catch (e) {
    console.error('[backup] staged restore swap failed', e);
    return false;
  }
}
