import fs from 'node:fs';
import { db, DATA_DIR } from '../db/index';
import { applyJob } from '../jobs/derived';
import motifs from '../jobs/motifs_v2.job';
import { refreshEvidence } from '../routes/evidence';
import { courseIdsJob } from '../jobs/course_ids_v1.job';
import { labelsJob, missingRows } from '../jobs/labels_v1.job';
import { refreshDeck } from '../model/deck';
import { fillLabels } from '../jobs/move_labels';
import { invalidateGameEvidence } from '../model/bayes';
import { fillTheirAccuracy } from '../sync/theirAccuracy';
import { fillRated } from '../sync/ratedFlag';
import { fetchMonth } from '../sync/index';
import { lightSyncKilled } from '../config';

let stopped = false;
let retry: ReturnType<typeof setTimeout> | null = null;

let retryMs = 60_000;

async function rated(): Promise<void> {
  const r = await fillRated({ dir: `${DATA_DIR}/archives`, fetchMonth: lightSyncKilled() ? null : fetchMonth, stop: () => stopped });
  if (r.filled) {
    console.log(`[rated] ${r.filled} games filled in, ${r.unmatched} in no archive so far`);
    invalidateGameEvidence();
    await refreshEvidence();
  }
  if (r.pending.length && !stopped && !lightSyncKilled()) {
    retry = setTimeout(() => { rated().catch((e) => console.error('[rated]', e)); }, retryMs);
    retryMs = 10 * 60_000;
    retry.unref?.();
  }
}

async function run() {
  await rated();
  await fillTheirAccuracy(`${DATA_DIR}/archives`);
  for (const job of [courseIdsJob(DATA_DIR), motifs, labelsJob]) {
    if (stopped) return;
    if (job === labelsJob) {
      const filled = await fillLabels({ stop: () => stopped });
      if (filled.games) console.log('[labels]', filled);
      if (stopped) return;
    }
    const result = await applyJob(db, DATA_DIR, job);
    console.log('[derived]', result);
    if (result.skipped || (job !== motifs && job !== labelsJob)) continue;
    if (job === labelsJob) {
      invalidateGameEvidence();
      console.log(`[labels] ${missingRows(db)} of his moves over a line have no mistakes row until the game is analysed again`);
    }
    const finishedAt = Date.now();
    const evidence = await refreshEvidence();
    if (evidence.computedTs < finishedAt) await refreshEvidence();
  }

  if (!stopped) console.log('[deck]', refreshDeck() ?? 'left alone');
}

export default {
  name: 'derived-jobs',
  boot() {
    if (process.env.CHESSLAB_DERIVED_JOBS === '0' || fs.existsSync(`${DATA_DIR}/derived-jobs.off`)) return;
    setImmediate(() => { if (!stopped) run().catch((e) => console.error('[derived]', e)); });
  },
  stop() { stopped = true; if (retry) clearTimeout(retry); },
};
