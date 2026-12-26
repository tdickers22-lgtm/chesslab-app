import { Router } from 'express';
import { db } from '../db/index';
import {
  getSyncStatus, runSyncCycle, startAutoSyncLoop, resetSyncBackoff, legacyLoopStarted, unseenGameIds, markGamesSeen, listState,
} from '../sync/index';
import * as light from '../sync/light';
import { ratedOnlySince } from '../sync/ratedFlag';
import { lightSyncKilled } from '../config';

const router = Router();

const countGames = db.prepare('SELECT COUNT(*) c FROM games -- all kinds');

const newestGame = db.prepare(
  "SELECT MAX(end_time) t FROM games WHERE COALESCE(source, 'chesscom') = 'chesscom' AND time_class != 'coach' -- all kinds: what arrived");

const NEW_IDS_IN_STATUS = 200;

const msUntil = (at: number | null, now: number) => (at === null ? null : Math.max(0, at - now));

router.get('/status', (req, res) => {
  if (req.query.page === 'visible' || req.query.page === 'hidden') light.pageOpen(req.query.page === 'visible');
  const now = Date.now();
  const s = getSyncStatus();
  const l = light.status();
  const legacy = l.mode === 'legacy';
  const checkedAt = s.lastCheck ? Date.parse(s.lastCheck) : NaN;
  const newest = (newestGame.get() as { t: number | null }).t;
  const unseen = unseenGameIds();
  const nextLight = [l.nextFetchAt, l.nextCycleAt].filter((t): t is number => t !== null);
  res.json({
    lastCheck: s.lastCheck,
    running: s.running || l.fetching || l.analysing,
    lastNewGames: s.lastNewGames,
    lastAnalyzed: legacy ? s.lastAnalyzed : l.lastAnalysed,
    lastError: s.lastError,
    totalGames: (countGames.get() as { c: number }).c,

    pendingAnalysis: l.queuedAnalysis,
    nextRunInMs: legacy
      ? (s.nextRunAt === null ? null : Math.max(0, s.nextRunAt - now))
      : (nextLight.length ? Math.max(0, Math.min(...nextLight) - now) : null),

    offline: s.offline,
    consecutiveFailures: s.consecutiveFailures,
    staleMs: Number.isNaN(checkedAt) ? null : Math.max(0, now - checkedAt),
    syncGapFrom: s.syncGapFrom,

    mode: l.mode,

    forcedOff: l.forcedOff,

    lastFetchTs: l.lastFetchTs,
    lastFetchError: l.lastFetchError,

    newestGameTs: newest == null ? null : newest * 1000,

    ...listState(),

    newSinceVisit: unseen.length,
    newGameIds: unseen.slice(-NEW_IDS_IN_STATUS),

    queuedAnalysis: l.queuedAnalysis,
    recentQueued: l.recentQueued,

    lastSkipReason: l.lastSkipReason,
    lastSkipTs: l.lastSkipTs,
    fetching: l.fetching,
    analysing: l.analysing,
    catchingUp: l.catchingUp,
    currentGameId: l.currentGameId,
    lastCycleTs: l.lastCycleTs,
    analysedTotal: l.analysedTotal,
    nextFetchInMs: msUntil(l.nextFetchAt, now),
    nextCycleInMs: msUntil(l.nextCycleAt, now),

    ratedOnlyNews: ratedOnlySince(now) !== null,
  });
});

router.post('/now', (_req, res) => {
  if (legacyLoopStarted()) {
    const wasRunning = getSyncStatus().running;
    resetSyncBackoff();
    void runSyncCycle();
    res.status(202).json({ started: !wasRunning, alreadyRunning: wasRunning, mode: 'legacy' });
    return;
  }
  const r = light.syncNow();
  res.status(202).json({
    started: r.started,
    alreadyRunning: r.alreadyRunning,
    mode: light.status().mode,
    ...(r.reason ? { reason: r.reason } : {}),
  });
});

router.post('/refresh', (_req, res) => {
  res.json({ started: light.maybeRefresh() });
});

router.post('/seen', (_req, res) => {
  res.json({ cleared: markGamesSeen() });
});

export function startAutoSync() {
  const wanted = (process.env.CHESSLAB_AUTOSYNC ?? '').trim().toLowerCase();
  if (wanted !== 'full') {
    console.log(`[sync] legacy full loop off${wanted === '0' ? ' (CHESSLAB_AUTOSYNC=0)' : ''}, light sync handles new games`);
    return;
  }
  if (lightSyncKilled()) {
    console.log('[sync] legacy full loop not started: CHESSLAB_LIGHTSYNC=0 switches all sync off');
    return;
  }
  startAutoSyncLoop();
}

export default router;
