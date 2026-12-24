import { Router } from 'express';
import { suggestedQuestions } from '../explain/coachfacts';
import { handleAsk } from './review';
import { reviewStatus } from '../review/status';
import { db, DATA_DIR } from '../db/index';

const router = Router();

router.get('/suggestions', (_req, res) => {
  try {
    res.json({ suggestions: suggestedQuestions() });
  } catch {
    res.json({ suggestions: ['What should I study this week?', 'What are my biggest weaknesses?'] });
  }
});

router.get('/status', async (_req, res) => {
  const s = await reviewStatus({ db, dataDir: DATA_DIR });
  res.json({ module: 'chat', model: s.model, modelReady: s.backend !== 'card', backend: s.backend, reason: s.reason });
});

router.post('/', (req, res) => handleAsk(req, res, () => ({
  kind: 'stats',
  question: String(req.body?.question ?? ''),
  history: Array.isArray(req.body?.history)
    ? pairs(req.body.history)
    : [],
}), (a) => ({
  answer: a.sentences.map((s) => s.text).join(' '),
  sentences: a.sentences,
  footer: a.footer,
  model: a.model,
  backend: a.backend,
  fallback: a.fallback,
  error: a.error ?? null,
})));

function pairs(h: unknown[]): Array<{ question: string; answer: string }> {
  const out: Array<{ question: string; answer: string }> = [];
  for (let i = 0; i < h.length; i++) {
    const m = h[i] as { role?: string; content?: string; question?: string; answer?: string };
    if (typeof m?.question === 'string' && typeof m?.answer === 'string') { out.push({ question: m.question, answer: m.answer }); continue; }
    const next = h[i + 1] as { role?: string; content?: string } | undefined;
    if (m?.role === 'user' && typeof m.content === 'string' && next?.role === 'assistant' && typeof next.content === 'string') {
      out.push({ question: m.content.slice(0, 1000), answer: next.content.slice(0, 2000) });
      i++;
    }
  }
  return out.slice(-4);
}

export default router;
