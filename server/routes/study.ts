import express, { Router } from 'express';
import { ingestSegments, studySummary, studyToday, studySessions } from '../model/study';

const router = Router();

export function foreignOrigin(secFetchSite: string | undefined): boolean {
  return secFetchSite === 'cross-site' || secFetchSite === 'same-site';
}

export function handleSegmentsPost(body: unknown, secFetchSite: string | undefined, now = Date.now()): { status: number; json: unknown } {
  if (foreignOrigin(secFetchSite)) return { status: 403, json: { error: 'cross-site write refused' } };
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return { status: 400, json: { error: 'bad json' } }; }
  }
  const b = (body && typeof body === 'object' ? body : {}) as { device?: unknown; sim?: unknown; segments?: unknown };
  if (!Array.isArray(b.segments)) return { status: 400, json: { error: 'segments must be a list' } };
  try {
    return { status: 200, json: { serverTime: now, results: ingestSegments(b.segments, { origin: 'live', device: b.device, sim: b.sim, now }) } };
  } catch (e) {
    return { status: 500, json: { error: (e as Error).message } };
  }
}

router.post('/segments', express.text({ type: 'text/plain', limit: '256kb' }), (req, res) => {
  const r = handleSegmentsPost(req.body, req.get('Sec-Fetch-Site'));
  res.status(r.status).json(r.json);
});

router.get('/summary', (req, res) => {
  try { res.json(studySummary({ range: req.query.range })); }
  catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

router.get('/today', (_req, res) => {
  try { res.json(studyToday()); }
  catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

router.get('/sessions', (req, res) => {
  try { res.json(studySessions({ before: req.query.before, limit: req.query.limit })); }
  catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

export default router;
