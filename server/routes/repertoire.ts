import { Router, type Response } from 'express';
import type { DrillCard, NoDrill, OpeningsStatus } from '../../shared/openings';
import { db } from '../db/index';
import { openingItem } from '../model/itemEstimates';
import { getRating, movedOf, rateItem } from '../model/ratings';
import { answerCard } from '../model/srs';
import { dueOpenings } from '../repertoire/deck';
import { MAX_LOSS } from '../repertoire/evals';
import { lookedAt, pageOpen } from '../repertoire/looks';
import { bestLine, playOn } from '../repertoire/playOn';
import { arm, leftLines, problemLines } from '../repertoire/problems';
import { build, built, choose, enough, gamesAs, MIN_COLOR, onHold, undo, undoable } from '../repertoire/store';
import { applyUci, importLine, posKey, type Color } from '../repertoire/tree';
import { linesView, nextCard, place, sectionOf, treeOf } from '../repertoire/view';
import { masterNext } from '../masters/client';

const router = Router();
const color = (v: unknown): Color | undefined => (v === 'white' || v === 'black' ? v : undefined);
const path = (v: unknown): string[] => (typeof v === 'string' ? v.split(/[,\s]+/).filter(Boolean).slice(0, 60) : []);
const say = (res: Response) => (e: unknown) => { console.error('[openings]', e); if (!res.headersSent) res.status(500).json({ error: 'Your openings could not be loaded. Try again.' }); };
const masterShares = async (sans: string[]) => {
  const m = await masterNext(sans).catch(() => null);
  return m && m.n >= 20 ? { n: m.n, moves: m.moves.map((x) => ({ san: x.san, share: x.n / m.n })) } : null;
};

router.get('/status', (_req, res) => {
  void (async () => {
    const b = built(), u = undoable(), due = dueOpenings();
    const lines = { white: 0, black: 0 }, pick = { white: 0, black: 0 };
    for (const r of db.prepare("SELECT color, COUNT(DISTINCT fen) n FROM repertoire_moves WHERE active = 1 AND substr(fen, instr(fen, ' ') + 1, 1) = substr(color, 1, 1) GROUP BY color").all() as Array<{ color: Color; n: number }>) lines[r.color] = r.n;
    for (const r of db.prepare("SELECT color, COUNT(*) n FROM repertoire_moves WHERE active = 1 AND mark = 'better' AND n >= 0 GROUP BY color").all() as Array<{ color: Color; n: number }>) pick[r.color] = r.n;
    pageOpen();
    res.json({
      games: gamesAs(), need: MIN_COLOR, built: b && { ts: b.ts, games: b.games }, hold: onHold(), undo: u && { ts: u.ts },
      looked: enough() ? await lookedAt() : { done: 0, of: 0 }, lines, pick,
      due: { white: due.filter((c) => c.data.color === 'white').length, black: due.filter((c) => c.data.color === 'black').length },
    } satisfies OpeningsStatus);
  })().catch(say(res));
});

router.post('/build', (_req, res) => { build('asked').then((r) => res.json({ ok: true, ...r })).catch(say(res)); });
router.post('/undo', (_req, res) => { res.json({ ok: undo() }); });

router.get('/lines', (req, res) => { linesView(color(req.query.color) ?? 'white').then((r) => res.json(r)).catch(say(res)); });
router.get('/place', (req, res) => {
  const sans = path(req.query.m);
  place(color(req.query.color) ?? 'white', sans).then(async (p) => {
    if (!p) { res.status(404).json({ error: 'These moves cannot be played.' }); return; }
    res.json({ ...p, masters: await masterShares(p.path) });
  }).catch(say(res));
});

router.post('/choose', (req, res) => {
  const c = color(req.body?.color), fen = String(req.body?.fen ?? ''), uci = req.body?.move as unknown;
  if (!c) { res.status(400).json({ error: 'white or black?' }); return; }
  const move = typeof uci === 'string' ? applyUci(fen, uci) : null;
  if (uci !== null && !move) { res.status(400).json({ error: 'That move cannot be played here.' }); return; }
  const key = posKey(fen);

  const own = (db.prepare("SELECT id, fen FROM repertoire_moves WHERE color = ? AND source = 'import'").all(c) as Array<{ id: number; fen: string }>).filter((r) => posKey(r.fen) === key);
  db.transaction(() => { for (const r of own) db.prepare('DELETE FROM repertoire_moves WHERE id = ?').run(r.id); choose(c, key, move && { move: move.uci, san: move.san }); })();
  build('own').then(() => res.json({ ok: true })).catch(say(res));
});

router.post('/import', (req, res) => {
  const c = color(req.body?.color), pgn = String(req.body?.pgn ?? '').trim();
  if (!c || !pgn) { res.status(400).json({ error: 'Write or paste some moves first.' }); return; }
  let r: ReturnType<typeof importLine>;
  try { r = importLine(c, pgn); } catch (e) { res.status(400).json({ error: (e as Error).message }); return; }
  build('own').then(() => res.json({ ok: true, ...r })).catch(say(res));
});

router.post('/drill', (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>, str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const refs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(-1_000) : []), from = Array.isArray(b.m) ? refs(b.m) : path(b.m);
  nextCard({ color: color(b.color), line: str(b.line), from: from.length ? from : undefined, after: str(b.after), seen: refs(b.seen), again: refs(b.again), extra: b.extra === true }).then(async (c) => {
    if (!c) { const due = dueOpenings(); res.json({ empty: true, due: due.length, soon: (db.prepare("SELECT MIN(due) FROM srs_cards WHERE kind = 'opening' AND retired = 0 AND reps > 0 AND due > ?").pluck().get(Date.now()) as number | null) ?? null } satisfies NoDrill); return; }
    const m = await masterShares(c.path);
    res.json({ ...c, masters: m && { n: m.n, share: Object.fromEntries(m.moves.slice(0, 12).map((x) => [x.san, x.share])) } } satisfies DrillCard);
  }).catch(say(res));
});

router.post('/drill/result', (req, res) => {
  const ref = String(req.body?.ref ?? ''), correct = !!req.body?.correct, timeMs = Number(req.body?.timeMs) || 0;
  const clientId = typeof req.body?.clientId === 'string' && req.body.clientId ? req.body.clientId.slice(0, 80) : undefined;
  const card = db.prepare("SELECT id, due, last_review FROM srs_cards WHERE kind='opening' AND ref = ?").get(ref) as { id: number; due: number; last_review: number | null } | undefined;
  if (!card) { res.status(404).json({ error: 'unknown card' }); return; }
  const now = Date.now(), ts = Number(req.body?.ts) > 0 ? Math.max(now - 30 * 86_400_000, Math.min(now, Number(req.body.ts))) : now;
  const src = clientId ? `o:${clientId}` : `o:${card.id}.${ts}`, c: Color = ref.startsWith('black|') ? 'black' : 'white';
  void treeOf(c).then((t) => {

    const key = ref.slice(c.length + 1), node = t.nodes.get(key), pos = t.pos.get(key), section = sectionOf(c, node?.name ?? null);
    const right = new Set(node?.moves.filter((m) => m.mark !== 'better').map((m) => m.move)), games = { right: pos?.moves.reduce((n, m) => n + (right.has(m.uci) ? m.n : 0), 0) ?? 0, of: pos?.n ?? 0 };

    const again = clientId !== undefined && db.prepare('SELECT 1 FROM card_reviews WHERE client_id = ?').get(clientId) !== undefined;

    const { nextDue, moved } = db.transaction(() => {
      const r = answerCard(card.id, correct, { timeMs: timeMs > 0 ? Math.min(timeMs, 600_000) : undefined, at: Math.max(ts, card.last_review ?? 0), clientId });
      return { nextDue: r.due, moved: again ? movedOf(src) : card.due <= ts ? rateItem(openingItem(ref, games, getRating('standard', ts).rating), { src, ts, score: correct ? 1 : 0, page: [section] }) : [] };
    })();
    res.json({ ok: true, nextDue, moved, repeat: !again && !moved.length, remaining: dueOpenings().length });
  }).catch(say(res));
});

router.post('/play', (req, res) => {
  const b = (req.body ?? {}) as { start?: unknown; moves?: unknown; uci?: unknown; line?: unknown }, ok = (u: unknown): u is string => typeof u === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u);
  if (typeof b.start !== 'string' || !Array.isArray(b.moves) || !b.moves.every(ok) || b.moves.length > 60 || (b.uci !== undefined && !ok(b.uci))) { res.status(400).json({ error: 'not a position' }); return; }
  (b.line ? bestLine({ start: b.start, moves: b.moves }).then((moves) => ({ moves })) : playOn({ start: b.start, moves: b.moves, uci: b.uci })).then((r) => res.json(r)).catch((e) => { console.error('[openings]', e); res.status(503).json({ error: 'Stockfish does not answer. Try again.' }); });
});

router.get('/problems', (req, res) => { const c = color(req.query.color); problemLines(c ? [c] : undefined).then((lines) => res.json({ lines, limit: MAX_LOSS })).catch(say(res)); });

router.post('/spar', (req, res) => {
  const id = req.body?.id === null ? null : String(req.body?.id ?? '');
  arm(id).then((ok) => (ok ? res.json({ ok }) : res.status(404).json({ error: 'That line is not there any more.' }))).catch(say(res));
});
router.get('/deviations', (req, res) => { leftLines(Math.min(Number(req.query.limit) || 30, 100)).then((r) => res.json(r)).catch(say(res)); });

export default router;

