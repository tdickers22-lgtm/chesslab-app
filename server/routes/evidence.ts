import { mistakesStamp } from '../model/mistakesStamp';
import { Router } from 'express';
import { db, getMeta, setMeta } from '../db/index';
import {
  computeEvidenceAsync, EVIDENCE_META_KEY, EVIDENCE_VERSION, type EvidenceReport, type ReplayCache,
} from '../model/evidence';
import { isEvidenceKey } from '../model/evidenceKeys';
import { readRecording } from '../sync/light';

export const MIN_RECOMPUTE_MS = 60 * 60 * 1000;
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 10 * 60 * 1000;
const FIRST_CHECK_MS = 5 * 60 * 1000;

interface Stored { report: EvidenceReport; inputKey: string }

const replays: ReplayCache = new Map();
let inflight: Promise<EvidenceReport> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

export function evidenceInputKey(): string {
  const g = db.prepare('SELECT COUNT(*) n, COALESCE(MAX(end_time), 0) t, COALESCE(SUM(analyzed), 0) a FROM games -- all kinds: a stamp').get() as { n: number; t: number; a: number };
  return `${g.n}|${g.t}|${g.a}|${mistakesStamp()}`;
}

export function readStoredEvidence(): Stored | null {
  const raw = getMeta(EVIDENCE_META_KEY);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Stored;
    if (s?.report?.version !== EVIDENCE_VERSION || !s.report.metrics) return null;
    return s;
  } catch {
    return null;
  }
}

export function evidenceDue(stored: Stored | null, now: number = Date.now(), key: string = evidenceInputKey()): boolean {
  if (!stored) return true;
  const age = now - stored.report.computedTs;
  if (age < MIN_RECOMPUTE_MS) return false;
  return stored.inputKey !== key || age >= MAX_AGE_MS;
}

export function refreshEvidence(now: number = Date.now()): Promise<EvidenceReport> {
  if (inflight) return inflight;
  const key = evidenceInputKey();
  inflight = computeEvidenceAsync(db, { now }, replays)
    .then((report) => {
      setMeta(EVIDENCE_META_KEY, JSON.stringify({ report, inputKey: key } satisfies Stored));
      return report;
    })
    .finally(() => { inflight = null; });
  return inflight;
}

export async function getEvidence(): Promise<{ report: EvidenceReport; stale: boolean }> {
  const stored = readStoredEvidence();
  if (!stored) return { report: await refreshEvidence(), stale: false };
  const due = evidenceDue(stored);
  if (due) refreshEvidence().catch((err) => console.error('[evidence] refresh failed:', err));
  return { report: stored.report, stale: due };
}

export function startEvidenceTimer(): void {
  if (timer) return;
  const tick = () => {
    timer = setTimeout(tick, CHECK_EVERY_MS);
    timer.unref?.();
    try {
      const stored = readStoredEvidence();
      if (stored && readRecording()) return;
      if (evidenceDue(stored)) refreshEvidence().catch((err) => console.error('[evidence] refresh failed:', err));
    } catch (err) {
      console.error('[evidence] check failed:', err);
    }
  };
  timer = setTimeout(tick, FIRST_CHECK_MS);
  timer.unref?.();
}

export function stopEvidenceTimer(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}

const router = Router();

router.get('/', async (_req, res) => {
  try {
    const { report, stale } = await getEvidence();
    res.json({ ...report, stale, refreshing: inflight !== null });
  } catch (err) {
    console.error('[evidence] failed:', err);
    res.status(500).json({ error: 'The evidence could not be computed.' });
  }
});

router.get('/:key', async (req, res) => {
  const key = req.params.key;
  if (!isEvidenceKey(key)) {
    res.status(404).json({ error: `No metric called ${key}.` });
    return;
  }
  try {
    const { report, stale } = await getEvidence();
    res.json({ key, metric: report.metrics[key], asOf: report.asOf, stale });
  } catch (err) {
    console.error('[evidence] failed:', err);
    res.status(500).json({ error: 'The evidence could not be computed.' });
  }
});

export default router;
