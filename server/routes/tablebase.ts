import { Router, type Response } from 'express';
import { db } from '../db/index';
import { bankNamed, masterItems, parseBankRef, restOfWay } from '../endgames/bank';
import { endingTags, familyNumbers, hisElo, masterNamed, nextTask, ownDeck, ownEndings, ownNamed, schedule } from '../endgames/decks';
import { LIVE, men } from '../endgames/know';
import { ownRef } from '../endgames/own';
import { BadQuestion, play, replay, type Settings } from '../endgames/rule';
import { convertItem, type Named } from '../model/itemEstimates';
import { movedOf, rateItem, seenItem } from '../model/ratings';
import { convertTargets } from '../model/session/context';
import { readPrefs } from '../prefs';
import { localStatus, warmLocal } from '../tablebase/local';
import { endgamePage, familySection, type EndgameGoal, type EndgameState } from '../../shared/endgames';

const router = Router();

db.exec(`CREATE TABLE IF NOT EXISTS tb_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  fen TEXT NOT NULL,
  goal TEXT,          -- win | draw | loss
  source TEXT,        -- what graded it: 'tablebase' | 'engine' | null (nothing could)
  uci TEXT NOT NULL,
  quality TEXT,       -- best | good | blunder | unknown
  verified INTEGER,   -- 1 only when a tablebase answered
  result TEXT         -- won | drawn | lost, once the drill ended on this ply
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_tb_attempts_ts ON tb_attempts(ts)');
const wrote = db.prepare('INSERT INTO tb_attempts (ts, fen, goal, source, uci, quality, verified, result) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');

const FEN = /^[1-8pnbrqk/]{10,80} [wb] [-kqKQ]{1,4} [-a-h1-8]{1,2} \d+ \d+$/i, MOVE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const GOALS = new Set<EndgameGoal>(['W', 'H', 'L', 'P', 'M', 'J']);
function state(b: Record<string, unknown>): EndgameState {
  const moves = b.moves ?? [];
  if (typeof b.start !== 'string' || !FEN.test(b.start) || !GOALS.has(b.goal as EndgameGoal)) throw new BadQuestion('need start and goal');
  if (!Array.isArray(moves) || moves.length > 600 || !moves.every((m) => typeof m === 'string' && MOVE.test(m))) throw new BadQuestion('need the moves so far');
  return { start: b.start, moves, goal: b.goal as EndgameGoal, mate: b.mate === true, spar: b.spar === true };
}
const fail = (res: Response, e: unknown) => (e instanceof BadQuestion ? res.status(400).json({ error: e.message }) : res.status(503).json({ error: `The move could not be checked: ${(e as Error).message}` }));
const settings = (): Settings => { const p = readPrefs().prefs; return { accept: p['endgames.accept'] as Settings['accept'], defender: p['endgames.defender'] as Settings['defender'], elo: hisElo() }; };

router.get('/families', (_req, res) => {
  warmLocal();
  const own = ownEndings();
  res.json({ families: familyNumbers(), decks: { wins: ownDeck('wins', own).length, draws: ownDeck('draws', own).length, convert: convertTargets().length, master: masterItems().size }, tables: localStatus().enabled });
});

router.get('/own', (_req, res) => {
  const of = db.prepare('SELECT g.opp_name opponent, g.end_time ts, m.move_played played FROM games g JOIN mistakes m ON m.game_id = g.id WHERE g.id = ? AND m.ply = ? -- all kinds: one position, by its own game');
  const all = ownEndings(), kept = [...ownDeck('wins', all).map((x) => ({ x, goal: 'W' })), ...ownDeck('draws', all).map((x) => ({ x, goal: 'H' }))];
  res.json({ endings: kept.map(({ x, goal }) => ({ ref: x.ref, goal, men: men(x.fen), rook: endingTags(x.fen)[0] === 'rookEndgame', fen: x.fen, ...(of.get(x.gameId, x.ply) as { opponent: string | null; ts: number; played: string }) })).sort((a, b) => b.ts - a.ts) });
});

router.get('/next', async (req, res) => {
  const page = String(req.query.page ?? 'mixed'), not = String(req.query.not ?? '').split(',').filter(Boolean).slice(0, 50), ref = typeof req.query.ref === 'string' ? req.query.ref : undefined;
  if (page !== 'own' && !endgamePage(page)) return res.status(404).json({ error: 'There is no such page of endings.' });
  try {
    const task = await nextTask(page, { ref, not, rookShare: readPrefs().prefs['endgames.rookShare'] }, LIVE);
    if (!task) return res.status(404).json({ error: ref ? 'This position cannot be played: it is lost, or it is not there any more.' : page === 'wins' || page === 'draws' || page === 'convert' ? 'There is no such position in your games yet.' : 'There is no position here yet.' });
    res.json(task);
  } catch (e) { fail(res, e); }
});

router.post('/play', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  try {
    const s = state(b), uci = b.uci === undefined ? undefined : String(b.uci);
    if (uci !== undefined && !MOVE.test(uci)) throw new BadQuestion('need a move');
    const before = replay(s).game.fen(), a = await play({ ...s, uci }, settings(), LIVE);
    if (uci) wrote.run(Date.now(), before, s.goal === 'W' || s.goal === 'L' ? 'win' : 'draw', a.by === 'tables' ? 'tablebase' : 'engine', uci, a.ok ? 'good' : 'blunder', a.by === 'tables' ? 1 : 0, a.end ? (s.goal === 'W' || s.goal === 'L' ? 'won' : 'drawn') : null);
    res.json(a);
  } catch (e) { fail(res, e); }
});

router.post('/line', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  try {
    const s = state(b), { game, seen } = replay(s), fen = game.fen(), cap = Math.max(1, Math.min(80, Number(b.cap) || 1));
    if (game.isGameOver()) throw new BadQuestion('it is over');
    if (men(fen) > 5) return res.json({ moves: (await LIVE.search(fen)).pv.slice(0, cap), by: 'engine' });

    const known = s.goal === 'L' || s.goal === 'P' ? restOfWay(`${s.goal} ${s.start}`, s.moves) : null;
    if (known) return res.json({ moves: known.slice(0, cap), by: 'tables' });
    const goal = s.goal === 'M' || s.goal === 'J' ? (b.won === true ? 'W' : 'H') : s.goal, lead: string[] = [];
    if (s.goal === 'J' && b.his === false) {
      const [r] = (await LIVE.replies({ fen, goal: goal as 'W' | 'H', seen: [], style: 'stubborn' })) ?? [];
      if (r) { game.move({ from: r.slice(0, 2), to: r.slice(2, 4), promotion: r[4] }); lead.push(r); }
    }
    const rest = game.isGameOver() ? [] : await LIVE.line({ fen: game.fen(), goal, seen: [...seen.keys()], mate: s.mate, cap });
    if (!rest) return res.json({ moves: [...lead, ...(await LIVE.search(game.fen())).pv.slice(0, cap)], by: 'engine' });
    res.json({ moves: [...lead, ...rest], by: 'tables' });
  } catch (e) { fail(res, e); }
});

router.post('/result', (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>, ref = String(b.ref ?? ''), id = typeof b.clientId === 'string' ? b.clientId.slice(0, 80) : '';
  if (!ref || typeof b.ok !== 'boolean' || !id) return res.status(400).json({ error: 'need ref, ok and clientId' });
  const src = `e:${id}`, had = movedOf(src);
  if (had.length) return res.json({ moved: had, repeat: false });
  const now = Date.now(), ts = Number(b.ts) > 0 ? Math.max(now - 30 * 86_400_000, Math.min(now, Number(b.ts))) : now, ok = b.ok;
  const score = ok && b.score === 0.5 ? 0.5 : ok ? 1 : 0;
  const log = db.prepare('INSERT OR IGNORE INTO endgame_attempts (client_id, ts, ref, item, page, family, goal, ok, score, how, moves, time_ms, first) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const done = (what: Named, section: string, o: { family?: string; goal: string; themes?: string[]; after?: () => void }) => {
    const repeat = seenItem(what.name);
    const moved = db.transaction(() => {

      if (!log.run(id, ts, ref, what.name, String(b.page ?? ''), o.family ?? null, o.goal, ok ? 1 : 0, score, String(b.how ?? '').slice(0, 20), typeof b.moves === 'string' ? b.moves.slice(0, 2_000) : '', Math.max(0, Math.round(Number(b.timeMs) || 0)), repeat ? 0 : 1).changes) return [];
      o.after?.();
      return repeat ? [] : rateItem(what, { src, ts, score, page: [section], themes: o.themes });
    })();
    res.json({ moved, repeat });
  };
  const bank = parseBankRef(ref);
  if (bank) {
    const x = bank.item;
    return done(bankNamed(x), familySection(x.family), { family: x.family, goal: x.goal, after: () => {
      schedule(x, bank.way, ok, now);

      if (x.goal === 'J') wrote.run(ts, `${x.board} ${x.black ? 'b' : 'w'} - - 0 1`, x.answer ? 'win' : 'draw', 'tablebase', '-', ok ? 'good' : 'blunder', 1, x.answer ? 'won' : 'drawn');
    } });
  }
  if (ref.startsWith('m.')) {
    const x = masterItems().get(ref.slice(2));
    return x ? done(masterNamed(x), 'endgame.master', { goal: x.goal, themes: endingTags(x.fen) }) : res.status(404).json({ error: 'unknown position' });
  }
  const at = ownRef(ref);
  if (!at) return res.status(404).json({ error: 'unknown position' });
  if (b.page === 'convert' || b.kind === 'convert') return done(convertItem(at.gameId, at.ply), 'endgame.convert', { goal: 'W' });

  if (b.goal === 'loss') return res.json({ moved: [], repeat: false });
  const m = db.prepare('SELECT fen, best_line line FROM mistakes WHERE game_id = ? AND ply = ? -- all kinds: one position, by its own game').get(at.gameId, at.ply) as { fen: string; line: string | null } | undefined;
  if (!m) return res.status(404).json({ error: 'unknown position' });
  const draws = b.page === 'draws' || b.goal === 'draw' || b.goal === 'H';
  done(ownNamed(at.gameId, at.ply, m.fen, m.line), draws ? 'endgame.draws' : 'endgame.wins', { goal: draws ? 'H' : 'W', themes: endingTags(m.fen) });
});

router.get('/status', (_req, res) => {
  warmLocal();
  res.json({ module: 'tablebase', ready: true, local: localStatus(), lichess: readPrefs().prefs['endgames.lichess'], attempts: db.prepare('SELECT COUNT(*) FROM tb_attempts').pluck().get() });
});

export default router;
