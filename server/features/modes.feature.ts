import { Router } from 'express';
import type { Feature } from './loader';
import { ANSWER_MODES, answer, defencesLeft, dropRepeat, makeRepeat, modeNumbers, nextBlindOwn, nextDefence, nextGuess, nextTactic, nextTwo, REPEAT_SIZES, repeatAnswer, repeatItems, repeatSets, repeatView, type AnswerMode } from '../model/modes';
import { judgeReply } from '../judge';
import { currentRapidRating } from '../model/session/context';
import { clampMs } from '../model/index';
import { NoPuzzle } from '../model/selection';
import { masters } from '../masters/index';

const router = Router();
const when = (v: unknown): number | undefined => (Number(v) > 0 ? Math.max(Date.now() - 30 * 86_400_000, Math.min(Date.now(), Number(v))) : undefined);
const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v.slice(0, 120) : undefined);
const num = (v: unknown): number | undefined => (v == null || !Number.isFinite(Number(v)) ? undefined : Number(v));
const NONE = 'There are no positions for this yet.';
const noGuess = (game?: string): string => (!masters() ? 'The master games are not on this Mac.' : game ? 'That game is not among the master games, or nobody won it.' : 'No game came up. Try again.');

router.get('/numbers', (_req, res) => { res.json(modeNumbers()); });

router.get('/next/:mode', (req, res) => {
  try {
    const mode = req.params.mode;
    const item = mode === 'tactic' ? nextTactic() : mode === 'two' ? nextTwo() : mode === 'defend' ? nextDefence() : mode === 'blind' ? nextBlindOwn()
      : mode === 'guess' ? nextGuess(text(req.query.game)) : undefined;
    if (item === undefined) { res.status(404).json({ error: `no mode ${mode}` }); return; }

    if (!item && mode !== 'defend' && mode !== 'blind') { res.status(404).json({ error: mode === 'guess' ? noGuess(text(req.query.game)) : NONE }); return; }
    res.json({ item, ...(mode === 'defend' ? { left: defencesLeft() } : {}) });
  } catch (e) { res.status(e instanceof NoPuzzle ? 404 : 500).json({ error: (e as Error).message }); }
});

router.post('/answer', (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>, mode = ANSWER_MODES.find((m) => m === b.mode) as AnswerMode | undefined, item = text(b.item);
  if (!mode || !item) { res.status(400).json({ error: 'need mode and item' }); return; }
  res.json(answer({ mode, item, kind: text(b.kind), choice: text(b.choice), ok: b.ok === true, timeMs: clampMs(b.timeMs), loss: num(b.loss), ref: num(b.ref), ts: when(b.ts), clientId: text(b.clientId) }));
});

router.post('/reply', async (req, res) => {
  const fen = String(req.body?.fen ?? ''), uci = String(req.body?.uci ?? '');
  if (!fen || uci.length < 4) { res.status(400).json({ error: 'need fen and uci' }); return; }

  try { res.json(await judgeReply({ fen, uci, rating: currentRapidRating() })); } catch { res.json({ ok: true, single: false, best: null, unavailable: true }); }
});

router.get('/repeat', (_req, res) => { res.json({ sets: repeatSets() }); });
router.post('/repeat', (req, res) => {
  const size = REPEAT_SIZES.find((n) => n === Number(req.body?.size));
  if (!size) { res.status(400).json({ error: `size must be ${REPEAT_SIZES.join(', ')}` }); return; }
  try { res.json({ set: makeRepeat({ spec: String(req.body?.spec ?? ''), size, name: text(req.body?.name), test: req.body?.test !== false }) }); } catch (e) { res.status(e instanceof NoPuzzle ? 404 : 500).json({ error: (e as Error).message }); }
});
router.get('/repeat/:id', (req, res) => { const set = repeatView(Number(req.params.id)); if (!set) res.status(404).json({ error: 'This set is gone.' }); else res.json({ set }); });
router.get('/repeat/:id/items', (req, res) => {
  const id = Number(req.params.id), round = Math.max(0, Math.round(Number(req.query.round)) || 0), test = req.query.test === '1';
  const items = repeatItems(id, round, test);
  res.json({ items, set: repeatView(id) });
});
router.delete('/repeat/:id', (req, res) => { dropRepeat(Number(req.params.id)); res.json({ sets: repeatSets() }); });
router.post('/repeat/answer', (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const set = repeatAnswer({ set: Number(b.set), round: Math.max(0, Math.round(Number(b.round)) || 0), test: b.test === true, puzzleId: String(b.puzzleId ?? ''), ok: b.ok === true, timeMs: clampMs(b.timeMs), ts: when(b.ts), clientId: text(b.clientId) });
  if (!set) { res.status(400).json({ error: 'unknown set or puzzle' }); return; }
  res.json({ set });
});

export default { name: 'modes', mount(app) { app.use('/api/modes', router); } } satisfies Feature;
