import type { Feature } from './loader';
import router, { startEvidenceTimer, stopEvidenceTimer } from '../routes/evidence';
import { db } from '../db/index';
import { registerTruthFns } from '../db/sqlfns';
import { pruneEngineCache } from '../db/migrate';
import { registerBusy } from '../sync/light';
import { isSparLive } from '../coach/coach';

const HOUR = 60 * 60 * 1000;
let pruneTimer: ReturnType<typeof setInterval> | null = null;
let unregisterBusy: (() => void) | null = null;

function prune(): void {
  try {
    const n = pruneEngineCache(db);
    if (n) console.log(`[evidence] engine_cache pruned by ${n} rows`);
  } catch (err) {
    console.error('[evidence] engine_cache prune failed:', err);
  }
}

export default {
  name: 'evidence',
  mount(app) {
    app.use('/api/evidence', router);
  },
  boot() {
    registerTruthFns(db);
    prune();
    pruneTimer = setInterval(prune, HOUR);
    pruneTimer.unref?.();
    unregisterBusy = registerBusy(() => (isSparLive() ? 'A Spar game is running.' : false));
    startEvidenceTimer();
  },
  stop() {
    if (pruneTimer) clearInterval(pruneTimer);
    pruneTimer = null;
    unregisterBusy?.();
    unregisterBusy = null;
    stopEvidenceTimer();
  },
} satisfies Feature;
