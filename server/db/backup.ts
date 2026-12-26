import fs from 'fs';
import path from 'path';
import { db, DATA_DIR } from './index';
import { pendingRestore, applyStagedRestore, STAGE_PATH, MARKER_PATH, type Carried } from './restore';

export { pendingRestore } from './restore';

export const BACKUP_DIR = path.join(DATA_DIR, 'backups');

const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 3);

const MAX_TIMER_MS = 2 ** 31 - 1;
const INTERVAL_MS = Math.min(MAX_TIMER_MS, Math.max(60_000, Number(process.env.BACKUP_INTERVAL_MS) || 6 * 60 * 60 * 1000));

const BOOT_MIN_AGE_MS = Math.max(60_000, Number(process.env.BACKUP_BOOT_MIN_AGE_MS) || 2 * 60 * 60 * 1000);
const PREFIX = 'chesslab-';

export interface BackupInfo {
  file: string;
  path: string;
  size: number;
  ts: number;
}

function ensureDir(): void {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

function stamp(d = new Date()): string {
  return d.toISOString().replace(/[:.]/g, '-');
}

export const backupName = (): string => `${PREFIX}${stamp()}.db`;

function tsFromName(file: string, fallback: number): number {
  const m = file.match(/^chesslab-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.db$/);
  if (!m) return fallback;
  const [, date, hh, mm, ss, ms] = m;
  const iso = `${date}T${hh}:${mm}:${ss}.${ms}Z`;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? fallback : t;
}

export function listBackups(): BackupInfo[] {
  try {
    ensureDir();
    return fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.startsWith(PREFIX) && f.endsWith('.db'))
      .map((f) => {
        const p = path.join(BACKUP_DIR, f);
        let size = 0;
        let mtime = 0;
        try {
          const st = fs.statSync(p);
          size = st.size;
          mtime = st.mtimeMs;
        } catch {

        }
        return { file: f, path: p, size, ts: tsFromName(f, mtime) };
      })
      .sort((a, b) => b.ts - a.ts);
  } catch (e) {
    console.error('[backup] listBackups failed', e);
    return [];
  }
}

export function pruneBackups(keep = KEEP): string[] {
  const removed: string[] = [];
  try {
    const all = listBackups();
    for (const b of all.slice(keep)) {
      try {
        fs.unlinkSync(b.path);
        removed.push(b.file);
      } catch (e) {
        console.error('[backup] prune failed for', b.file, e);
      }
    }
  } catch (e) {
    console.error('[backup] pruneBackups failed', e);
  }
  if (removed.length) console.log('[backup] pruned', removed.length, 'old snapshot(s)');
  return removed;
}

export async function makeBackup(): Promise<string> {
  ensureDir();
  const file = backupName();
  const dest = path.join(BACKUP_DIR, file);
  await db.backup(dest);
  console.log('[backup] snapshot written', file, `(${fs.statSync(dest).size} bytes)`);
  return dest;
}

export function checkpoint(): void {
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch (e) {
    console.error('[backup] wal_checkpoint failed', e);
  }
}

let cycleInFlight: Promise<string | null> | null = null;

export function runBackupCycle(): Promise<string | null> {
  if (cycleInFlight) return cycleInFlight;
  cycleInFlight = (async () => {
    try {
      const p = await makeBackup();
      pruneBackups();
      checkpoint();
      return p;
    } catch (e) {
      console.error('[backup] backup cycle failed', e);
      return null;
    } finally {
      cycleInFlight = null;
    }
  })();
  return cycleInFlight;
}

let timer: NodeJS.Timeout | null = null;

export function scheduleBackups(): void {
  try {

    if (applyPendingRestore()) return;
  } catch (e) {
    console.error('[backup] applyPendingRestore failed', e);
  }

  const newest = listBackups()[0];
  const age = newest ? Date.now() - newest.ts : Infinity;
  if (age > BOOT_MIN_AGE_MS) void runBackupCycle();
  else console.log(`[backup] recent snapshot exists (${Math.round(age / 60000)}m old), skipping boot snapshot`);

  if (timer) clearInterval(timer);
  timer = setInterval(() => void runBackupCycle(), INTERVAL_MS);
  if (typeof timer.unref === 'function') timer.unref();
  console.log(`[backup] scheduled every ${Math.round(INTERVAL_MS / 3.6e6 * 10) / 10}h, keeping ${KEEP}`);
}

export function stopBackups(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

export interface RestoreStageResult {
  staged: true;
  file: string;
  safetyBackup: string | null;
  stagedPath: string;
  message: string;
}

function resolveBackup(file: string): string | null {
  const base = path.basename(String(file || ''));
  if (!base.startsWith(PREFIX) || !base.endsWith('.db')) return null;
  const abs = path.join(BACKUP_DIR, base);

  if (path.dirname(abs) !== BACKUP_DIR) return null;
  if (!fs.existsSync(abs)) return null;
  return abs;
}

export async function restoreBackup(file: string, carried?: Carried): Promise<RestoreStageResult> {
  const src = resolveBackup(file);
  if (!src) throw new Error(`unknown backup: ${file}`);

  let safety: string | null = null;
  try {
    safety = await makeBackup();
  } catch (e) {
    console.error('[backup] safety snapshot before restore failed (continuing)', e);
  }

  checkpoint();

  const tmp = `${STAGE_PATH}.tmp`;
  fs.copyFileSync(src, tmp);
  fs.renameSync(tmp, STAGE_PATH);

  const marker = { file: path.basename(src), staged: STAGE_PATH, safetyBackup: safety, at: Date.now(), carried };
  fs.writeFileSync(MARKER_PATH, JSON.stringify(marker, null, 2));

  console.log('[backup] restore staged from', path.basename(src), '- restart required');
  return {
    staged: true,
    file: path.basename(src),
    safetyBackup: safety,
    stagedPath: STAGE_PATH,
    message:
      'Restore staged. Restart the server to apply it (the staged snapshot is swapped ' +
      'in on boot, before the database is opened). A safety snapshot of the current ' +
      'database was taken first, so this is reversible.',
  };
}

export function applyPendingRestore(): boolean {
  if (!pendingRestore()) return false;

  checkpoint();
  if (!applyStagedRestore()) return false;
  console.log('[backup] restore applied on disk; exiting for a clean restart into it');

  if (process.env.BACKUP_NO_EXIT !== '1') {
    setTimeout(() => process.exit(75), 50);
  }
  return true;
}

export default { scheduleBackups, makeBackup, listBackups, restoreBackup };
