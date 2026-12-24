import { Router } from 'express';
import { existsSync, statSync } from 'fs';
import path from 'path';
import { db, DATA_DIR } from '../db/index';
import { netStatus } from '../net/reachability';

const router = Router();

const BOOT_AT = Date.now();

router.get('/', (_req, res) => {
  res.json({ ok: true, uptimeSec: Math.round((Date.now() - BOOT_AT) / 1000) });
});

const REASONS: Record<string, string> = {
  ENOTFOUND: 'DNS lookup failed',
  EAI_AGAIN: 'DNS temporarily unavailable',
  ECONNREFUSED: 'connection refused',
  ECONNRESET: 'connection reset',
  ETIMEDOUT: 'connection timed out',
  EHOSTUNREACH: 'host unreachable',
  ENETUNREACH: 'network unreachable',
  ENETDOWN: 'network is down',
  ABORT_ERR: 'request aborted',
  UND_ERR_CONNECT_TIMEOUT: 'connection timed out',
};

router.get('/net', (_req, res) => {
  const n = netStatus();
  const reason = n.lastErrorCode ? (REASONS[n.lastErrorCode] ?? n.lastErrorCode) : n.lastError;
  res.json({
    ...n,

    detail: !n.online
      ? `Offline, ${reason ?? 'network unreachable'}${n.lastHost ? ` (${n.lastHost})` : ''}`

      : n.consecutiveFailures > 0 ? `Online (${n.consecutiveFailures} recent failure)`
      : n.lastSuccessAt ? 'Online'
      : 'Online (no outbound request yet)',
  });
});

router.get('/full', (_req, res) => {
  const size = (f: string) => {
    const p = path.join(DATA_DIR, f);
    return existsSync(p) ? statSync(p).size : null;
  };
  let games: number | null = null;
  let puzzles: number | null = null;
  try { games = (db.prepare('SELECT COUNT(*) c FROM games -- all kinds').get() as { c: number }).c; } catch {  }
  try { puzzles = (db.prepare('SELECT COUNT(*) c FROM puzzles').get() as { c: number }).c; } catch {  }

  res.json({
    ok: true,
    uptimeSec: Math.round((Date.now() - BOOT_AT) / 1000),
    pid: process.pid,
    node: process.version,
    port: Number(process.env.PORT || 4777),
    data: {
      dir: DATA_DIR,
      chesslabDbBytes: size('chesslab.db'),
      mastersDbBytes: size('masters.db'),
      coursesBuilt: existsSync(path.join(DATA_DIR, 'courses')),
    },
    counts: { games, puzzles },
    net: netStatus(),
  });
});

export default router;
