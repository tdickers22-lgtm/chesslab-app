import { Router } from 'express';
import * as model from '../model/index';
import { MODE_THEMES, NoPuzzle, pickModePuzzle, pickStandardPuzzle, pickBlindDiagram, pickBlindPuzzle, type ModeTrack } from '../model/selection';
import { parseSet, themeTags } from '../../shared/puzzleSet';
import { levelOfSet, pageOfSet } from '../../shared/ratings';
import { warmDrillLines, withDrillLines } from '../model/drilline';
import { cardThemes } from '../model/cardThemes';
import { bringBack, dailyDeck, deckStatus, parkAgain, parkedCards, sibling, themedCards, toldDeck, undoDeck } from '../model/deck';
import { answerCard, cardLevel, type SrsCardRow } from '../model/srs';
import { nearest } from '../model/ratings';
import { judge } from '../judge';
import { activeBlock } from '../model/session/store';
import { currentRapidRating, filteredSrsCards, filteredSrsPool, missedChanceCards, missedChanceCount } from '../model/session/context';
import { LEAKS, type Leak } from '../model/session/types';
import { db } from '../db/index';
import { readPrefs } from '../prefs';
import { gameAt } from '../model/positionBankBuild';

const router = Router();

const { loadPuzzle, clampMs } = model;

const pendingTargets = new Map<string, string>();
const PENDING_TARGET_CAP = 500;
function stashTarget(puzzleId: string, theme: string): void {
  pendingTargets.delete(puzzleId);
  pendingTargets.set(puzzleId, theme);
  if (pendingTargets.size > PENDING_TARGET_CAP) {
    const oldest = pendingTargets.keys().next().value;
    if (oldest !== undefined) pendingTargets.delete(oldest);
  }
}

router.get('/report', (_req, res) => res.json(model.report()));
router.get('/calibration', (_req, res) => res.json(model.computeCalibration()));

router.get('/next', (req, res) => {
  const track = String(req.query.track || 'standard');
  try {
    if (track === 'blind' && req.query.kind === 'diagram') {
      res.json({ ...pickBlindDiagram(), userRating: model.getRating('blind.diagram') });
    } else if (track === 'blind') {
      const { puzzle, effective, caps } = pickBlindPuzzle();
      res.json({ puzzle, effective, caps, userRating: model.getRating('blind.empty') });
    } else if (Object.hasOwn(MODE_THEMES, track)) {
      const prefs = readPrefs().prefs, { puzzle } = pickModePuzzle(track as ModeTrack, prefs['puzzles.offset']);
      res.json({ puzzle: { ...puzzle, themes: prefs['puzzles.showTheme'] ? puzzle.themes : [] }, section: track, rated: true, userRating: model.getRating(track) });
    } else {

      const prefs = readPrefs().prefs;
      const set = parseSet(new URLSearchParams(req.originalUrl.split('?')[1] ?? ''));
      set.pool ??= prefs['puzzles.pool'] as 'new' | 'failed' | 'all';
      const { puzzle, targetTheme, probe } = pickStandardPuzzle(set, prefs['puzzles.offset']);
      if (targetTheme) stashTarget(puzzle.id, targetTheme);

      res.json({ puzzle: { ...puzzle, themes: prefs['puzzles.showTheme'] ? puzzle.themes : [] }, targeted: targetTheme != null, probe, section: levelOfSet(set), rated: pageOfSet(set) !== null, userRating: model.getRating(levelOfSet(set)) });
    }
  } catch (e) {
    res.status(e instanceof NoPuzzle ? 404 : 500).json({ error: (e as Error).message });
  }
});

function attributedBlockId(req: { body?: unknown; query?: unknown }): string | undefined {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const query = (req.query ?? {}) as Record<string, unknown>;
  const raw = typeof body.blockId === 'string' ? body.blockId
    : typeof query.blockId === 'string' ? query.blockId : '';
  const claimed = raw.trim();
  if (!claimed) return undefined;
  const active = activeBlock();
  return active && active.blockId === claimed ? claimed : undefined;
}

const TRACKS: readonly model.Track[] = ['standard', 'blind', 'calc', 'chances', 'defend', 'tactic'];

router.post('/attempt', async (req, res) => {
  const { track: named, puzzle, puzzleId, success, timeMs, clientId, moves, probe, set, ts, peek, ahead } = (req.body ?? {}) as Record<string, unknown>;
  const id = typeof puzzleId === 'string' && puzzleId ? puzzleId : (puzzle as any)?.id;
  const track = TRACKS.find((t) => t === named);
  if (!track || typeof id !== 'string' || !id) {
    res.status(400).json({ error: `need track (${TRACKS.join('|')}) and puzzle id` });
    return;
  }
  const loaded = loadPuzzle(id);
  if (!loaded) { res.status(400).json({ error: `unknown puzzle id ${id}` }); return; }

  const userMoves = model.parseUciMoves(moves);

  const given = track === 'blind' && Number(ahead) > 0 ? Math.min(Math.round(Number(ahead)), loaded.puzzle.moves.length - 1) : undefined;
  const asked = given && given % 2 ? { ...loaded.puzzle, fen: model.fenAfter(loaded.puzzle.fen, loaded.puzzle.moves.slice(0, given - 1)), moves: loaded.puzzle.moves.slice(given - 1) } : loaded.puzzle;
  let derived = userMoves ? model.verifySolution(asked, userMoves) : null;

  const off = derived === false && success && userMoves && readPrefs().prefs['puzzles.acceptGood'] ? model.deviation(asked, userMoves) : null;
  if (off) {
    const v = await judge({ ...off, rating: currentRapidRating(), target: model.mateTask(loaded.puzzle.themes) }).catch(() => null);
    if (!v || v.unavailable) { res.status(503).json({ error: 'The engine could not check this move. It is sent again.' }); return; }
    derived = v.equivalent;
  }
  const finalSuccess = derived == null ? !!success : derived && !!success;
  const page = track === 'standard' ? pageOfSet(parseSet(new URLSearchParams(typeof set === 'string' ? set : ''))) : undefined;
  const result = model.recordAttempt({
    track, puzzle: loaded.puzzle, success: finalSuccess, timeMs: clampMs(timeMs), solvePlies: loaded.solvePlies,
    clientId: typeof clientId === 'string' ? clientId : undefined,
    verified: derived == null ? undefined : true,
    probe: probe == null ? undefined : probe === true || probe === 1,
    blockId: attributedBlockId(req),
    peek: peek === true, ahead: given,
    page: page === undefined ? undefined : page === null ? [] : [page],
    ts: Number(ts) > 0 ? Math.max(Date.now() - 30 * 86_400_000, Math.min(Date.now(), Number(ts))) : undefined,
  });
  const targetTheme = pendingTargets.get(id) ?? null;
  pendingTargets.delete(id);

  res.json({ ...result, success: finalSuccess, targetTheme, themes: loaded.puzzle.themes });
});

router.get('/weaknesses', (_req, res) => res.json(model.themeWeaknesses()));

function served(rows: ReadonlyArray<Omit<SrsCardRow, 'streak' | 'kept'>>, sisters = false) {
  const label = db.prepare('SELECT label FROM move_labels WHERE game_id = ? AND ply = ?');
  const { cards, pending } = withDrillLines(rows.map((r) => {
    const other = sisters ? sibling(r as SrsCardRow) : null;
    return other ? { ...r, fen: other.fen, kind: other.kind, data: JSON.stringify(other.data), sister: true } : r;
  }));
  return { pending, cards: cards.map((c) => {
    if (c.kind !== 'mistake' || !c.data?.gameId) return { ...c, label: null };
    const at = [String(c.data.gameId), Number(c.data.ply)] as const, themes = cardThemes(...at);
    return { ...c, data: themes ? { ...c.data, themes } : c.data, label: (label.get(...at) as { label: string } | undefined)?.label ?? null };
  }) };
}

router.get('/srs/due', (req, res) => {
  dailyDeck();
  const themes = themeTags(parseSet(new URLSearchParams({ theme: String(req.query.theme ?? '') })));
  const { cards, pending } = served(themes.length ? themedCards(themes) : model.dueCards(30), !themes.length);
  res.json({ cards, dose: model.doseStatus(), deck: deckStatus() });
  void warmDrillLines(pending);
});

router.get('/srs/deck', (req, res) => { res.json({ deck: deckStatus(), cards: parkedCards(Math.max(0, Number(req.query.from) || 0)) }); });
router.post('/srs/deck/told', (_req, res) => { toldDeck(); res.json({ deck: deckStatus() }); });
router.post('/srs/deck/undo', (_req, res) => {
  if (!undoDeck()) { res.status(409).json({ error: 'The 30 days are over. Bring cards back one by one.' }); return; }
  res.json({ deck: deckStatus() });
});
router.post('/srs/deck/park', (_req, res) => { parkAgain(); res.json({ deck: deckStatus() }); });
router.post('/srs/deck/back', (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger).slice(0, 200);
  if (!ids.length) { res.status(400).json({ error: 'need ids' }); return; }
  res.json({ back: bringBack(ids), deck: deckStatus() });
});

router.post('/srs/add', (req, res) => {
  const ids = (Array.isArray(req.body?.puzzleIds) ? req.body.puzzleIds : []).filter((x: unknown) => typeof x === 'string').slice(0, 100) as string[];
  const track = req.body?.track === 'rush' ? 'rush' : 'standard';
  let added = 0;
  for (const id of ids) {
    const p = loadPuzzle(id);
    if (!p) continue;
    model.failedPuzzleCard(track, p.puzzle); added++;
    db.prepare("UPDATE srs_cards SET kept = 1 WHERE kind = 'puzzle' AND ref = ?").run(`${track}:${id}`);
  }
  if (!added) { res.status(400).json({ error: 'need puzzleIds' }); return; }
  res.json({ added });
});

router.get('/srs/filtered', (req, res) => {
  const rawLeak = typeof req.query.leak === 'string' ? req.query.leak.trim() : '';
  const leak = rawLeak ? (LEAKS as readonly string[]).includes(rawLeak) ? (rawLeak as Leak) : undefined : null;
  if (leak === undefined) {
    res.status(400).json({ error: `leak must be one of ${LEAKS.join('|')}` });
    return;
  }
  const rawLimit = Number(req.query.limit);
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.round(rawLimit))) : 30;
  try {
    const nowTs = Date.now();
    const { cards, pending } = served(filteredSrsCards({ leak, limit, nowTs }));
    const pool = filteredSrsPool(nowTs);
    res.json({
      cards,
      pool: { total: leak ? pool.byLeak[leak] ?? 0 : pool.total, leak },
    });
    void warmDrillLines(pending);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

router.get('/srs/chances', (_req, res) => {

  const all = missedChanceCards(100), begun = all.filter((c) => c.reps > 0).slice(0, 12), level = model.getRating('chances').rating;
  const { cards, pending } = served([...begun, ...nearest(all.filter((c) => !c.reps), level, cardLevel, 12 - begun.length)]), pgn = db.prepare('SELECT pgn FROM games WHERE id = ?').pluck();
  const same = (a: string, b: string) => a.split(' ').slice(0, 3).join() === b.split(' ').slice(0, 3).join();

  const withLast = cards.map((c) => {
    const g = c.data?.gameId ? gameAt(String(pgn.get(c.data.gameId) ?? ''), Number(c.data.ply)) : null;
    return g && same(g.fen, c.fen) ? { ...c, data: { ...c.data, before: { fen: g.prev, move: g.last } } } : c;
  });
  res.json({ cards: withLast, pool: { total: missedChanceCount(), leak: null } });
  void warmDrillLines(pending);
});

router.post('/srs/judge', async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const fen = String(body.fen ?? ''), uci = String(body.uci ?? '');
  if (!fen || uci.length < 4) return res.status(400).json({ error: 'fen and uci are required' });
  const rating = Number(body.rating) > 0 ? Number(body.rating) : currentRapidRating();
  try {
    res.json(await judge({ fen, uci, rating, target: body.target === 'mate' ? 'mate' : typeof body.puzzleId === 'string' ? model.mateTask(loadPuzzle(body.puzzleId)?.puzzle.themes ?? []) : null }));
  } catch {
    res.json({ verdict: 'wrong', equivalent: false, before: null, after: null, loss: null, played: uci, playedCp: null, bestCp: null, bestUci: null, lossCp: null, source: null, unavailable: true });
  }
});

router.post('/srs/prioritize', (req, res) => {
  const body = (req.body ?? {}) as { mistakeIds?: unknown; gameId?: unknown; plies?: unknown };
  const pairs: Array<{ gameId: string; ply: number }> = [];
  if (Array.isArray(body.mistakeIds)) {
    const get = db.prepare('SELECT game_id, ply FROM mistakes WHERE id = ?');
    for (const raw of body.mistakeIds.slice(0, 50)) {
      const r = get.get(Number(raw)) as { game_id: string; ply: number } | undefined;
      if (r) pairs.push({ gameId: r.game_id, ply: r.ply });
    }
  }
  if (typeof body.gameId === 'string' && Array.isArray(body.plies)) {
    for (const p of body.plies.slice(0, 50)) if (Number.isInteger(p)) pairs.push({ gameId: body.gameId, ply: p as number });
  }
  if (!pairs.length) return res.status(400).json({ error: 'name mistakeIds, or a gameId with plies' });
  const tomorrow = new Date();
  tomorrow.setHours(24, 0, 0, 0);
  const due = tomorrow.getTime();
  const findCard = db.prepare(`SELECT id, due FROM srs_cards WHERE kind = 'mistake' AND ref = ?`);

  const pull = { run: (at: number, id: number) => bringBack([id], at) };
  const mistake = db.prepare('SELECT fen, motifs, best_line FROM mistakes WHERE game_id = ? AND ply = ?');
  const out: Array<{ ref: string; status: 'pulled' | 'created' | 'no_mistake' }> = [];
  db.transaction(() => {
    for (const { gameId, ply } of pairs) {
      const ref = `${gameId}:${ply}`;
      const card = findCard.get(ref) as { id: number; due: number } | undefined;
      if (card) { pull.run(due, card.id); out.push({ ref, status: 'pulled' }); continue; }
      const m = mistake.get(gameId, ply) as { fen: string; motifs: string | null; best_line: string | null } | undefined;
      if (!m) { out.push({ ref, status: 'no_mistake' }); continue; }
      let motifs: string[] = [];
      let bestLine: string[] = [];
      try { motifs = JSON.parse(m.motifs || '[]'); } catch {  }
      try { bestLine = JSON.parse(m.best_line || '[]'); } catch {  }
      model.addCard('mistake', ref, m.fen, { themes: motifs.map((t) => t.replace(/^allowed:/, '')), bestLine, gameId, ply });
      const made = findCard.get(ref) as { id: number } | undefined;
      if (made) pull.run(due, made.id);
      out.push({ ref, status: 'created' });
    }
  })();
  res.json({ due, cards: out });
});

router.post('/srs/review', (req, res) => {
  const { cardId, pass, timeMs, clientId, ts, page } = req.body ?? {};
  const id = Number(cardId);
  if (!Number.isInteger(id)) { res.status(400).json({ error: 'need cardId' }); return; }
  try {

    const r = answerCard(id, !!pass, {
      timeMs: clampMs(timeMs), at: Number(ts) > 0 ? Math.max(Date.now() - 30 * 86_400_000, Math.min(Date.now(), Number(ts))) : undefined,
      clientId: typeof clientId === 'string' && clientId ? clientId.slice(0, 80) : undefined, page: page === 'chances' ? 'chances' : 'mistakes',
    });
    res.json({ nextDue: r.due, moved: r.moved, repeat: r.repeat });
  } catch {
    res.status(404).json({ error: `no srs card ${id}` });
  }
});

router.get('/attempts', (req, res) => {
  const track = String(req.query.track || 'standard');
  res.json(db.prepare('SELECT * FROM attempts WHERE track = ? ORDER BY ts DESC LIMIT 100').all(track));
});

router.get('/trends', (_req, res) => {
  const series = (track: string) =>

    db.prepare('SELECT COALESCE(rated_ts, ts) AS ts, rating_after AS rating FROM attempts WHERE track = ? AND rating_after IS NOT NULL ORDER BY COALESCE(rated_ts, ts), id').all(track);
  res.json({ standard: series('standard'), blind: series('blind') });
});

router.get('/activity', (_req, res) => {
  const puzzles = db.prepare(
    `SELECT date(ts/1000,'unixepoch','localtime') d, track, COUNT(*) n, COALESCE(SUM(success),0) solved
     FROM attempts GROUP BY d, track`,
  ).all() as any[];
  const coach = db.prepare(
    `SELECT date(ts/1000,'unixepoch','localtime') d, COUNT(*) n
     FROM coach_games WHERE result != 'abandoned' GROUP BY d`,
  ).all() as any[];

  const days: Record<string, { standard: number; blind: number; rush: number; standardSolved: number; blindSolved: number; rushSolved: number; coach: number; total: number }> = {};
  const get = (d: string) => (days[d] ??= { standard: 0, blind: 0, rush: 0, standardSolved: 0, blindSolved: 0, rushSolved: 0, coach: 0, total: 0 });
  for (const r of puzzles) {
    const day = get(r.d);
    if (r.track === 'standard') { day.standard = r.n; day.standardSolved = r.solved; }
    else if (r.track === 'blind') { day.blind = r.n; day.blindSolved = r.solved; }
    else if (r.track === 'rush') { day.rush = r.n; day.rushSolved = r.solved; }

    day.total += r.n;
  }
  for (const r of coach) { const day = get(r.d); day.coach = r.n; day.total += r.n; }
  res.json({ days });
});

export default router;
