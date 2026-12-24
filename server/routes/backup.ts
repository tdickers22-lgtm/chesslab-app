import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import {
  listBackups,
  makeBackup,
  restoreBackup,
  pendingRestore,
  checkpoint,
  BACKUP_DIR,
} from '../db/backup';
import { headVersion } from '../db/migrate';
import { db, DATA_DIR } from '../db/index';

const router = Router();

function fmt(b: import('../db/backup').BackupInfo) {
  return { file: b.file, size: b.size, ts: b.ts };
}

router.get('/list', (_req, res) => {
  try {
    const backups = listBackups().map(fmt);
    const total = backups.reduce((s, b) => s + b.size, 0);
    res.json({
      module: 'backup',
      dir: BACKUP_DIR,
      userVersion: Number(db.pragma('user_version', { simple: true })) || 0,
      headVersion: headVersion(),
      pending: pendingRestore(),
      count: backups.length,
      totalSize: total,
      backups,
    });
  } catch (e) {
    console.error('[backup] /list failed', e);
    res.status(500).json({ error: 'failed to list backups' });
  }
});

router.post('/now', async (_req, res) => {
  try {
    const p = await makeBackup();
    let size = 0;
    try { size = fs.statSync(p).size; } catch {  }
    res.json({ ok: true, file: path.basename(p), size, backups: listBackups().map(fmt) });
  } catch (e) {
    console.error('[backup] /now failed', e);
    res.status(500).json({ error: 'backup failed' });
  }
});

router.get('/export', async (_req, res) => {
  let tmp = '';
  try {
    checkpoint();
    tmp = path.join(DATA_DIR, `export-${Date.now()}.db`);
    await db.backup(tmp);
  } catch (e) {
    console.error('[backup] /export snapshot failed', e);
    if (tmp) { try { fs.rmSync(tmp, { force: true }); } catch {  } }
    return res.status(500).json({ error: 'export failed' });
  }

  const name = `chesslab-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  try {
    res.setHeader('Content-Length', String(fs.statSync(tmp).size));
  } catch {  }

  const stream = fs.createReadStream(tmp);
  const cleanup = () => { try { fs.rmSync(tmp, { force: true }); } catch {  } };
  stream.on('error', (e) => {
    console.error('[backup] /export stream error', e);
    cleanup();
    if (!res.headersSent) res.status(500).json({ error: 'export stream failed' });
    else res.destroy();
  });
  res.on('close', cleanup);
  stream.pipe(res);
});

router.post('/restore', async (req, res) => {
  const file = String(req.body?.file || '').trim();
  if (!file) return res.status(400).json({ error: 'file required' });
  try {
    const result = await restoreBackup(file);
    res.json({ ok: true, ...result });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'restore failed';
    const status = /unknown backup/.test(msg) ? 404 : 500;
    console.error('[backup] /restore failed', msg);
    res.status(status).json({ error: msg });
  }
});

export default router;
