import { Chess } from 'chess.js';
import type Database from 'better-sqlite3';
import { db } from '../db/index';
import { masters } from '../masters/index';
import { NO_SET, parseSet, setName, setQuery, type PuzzleSet } from '../../shared/puzzleSet';
import type { BlindOwn, DefendOwn, GuessGame, Guessed, ModeNumbers, RepeatItem, RepeatStage, RepeatView, TacticItem, TwoQuestion } from '../../shared/modes';
import { bank, bankItem, goodMoves, type QuietItem, type TwoItem } from './positionBank';
import { lookAfter } from './positionBankBuild';
import { loadPuzzle, recordAttempt } from './index';
import { NoPuzzle, pickTacticPuzzle, setLevel } from './selection';
import { cardThemes } from './cardThemes';
import { diagramRating } from './blindtax';
import { defendItem, guessItem, ownPosition, quietItem, twoItem, type Named } from './itemEstimates';
import { estimateItem } from './itemScale';
import { getRating, itemRating, movedOf, nearest, rateItem, seenItem } from './ratings';
import type { Moved } from '../../shared/ratings';
import { puzzleIndex, setWhere } from './puzzleIndex';

const kept = new Map<string, Database.Statement>();
const sql = (text: string): Database.Statement => { let s = kept.get(text); if (!s) { s = db.prepare(text); kept.set(text, s); } return s; };
const pickOf = <T>(list: readonly T[]): T | undefined => list[Math.floor(Math.random() * list.length)];

export type AnswerMode = 'tactic' | 'two' | 'defend' | 'blind' | 'guess';
export const ANSWER_MODES: readonly AnswerMode[] = ['tactic', 'two', 'defend', 'blind', 'guess'];
export interface ModeAnswer { mode: AnswerMode; item: string; kind?: string; choice?: string; ok: boolean; timeMs: number; loss?: number; ref?: number; ts?: number; clientId?: string }

const TOLD = 4;

function asked(a: ModeAnswer): { page: string; what: Named; themes?: string[]; otherWay?: boolean } | null {
  if (a.mode === 'tactic') { const x = bankItem('quiet', a.item); return x && { page: 'tactic', what: quietItem(x) }; }
  if (a.mode === 'two') { const x = bankItem('two', a.item); return x && { page: 'two', what: twoItem(x) }; }
  if (a.mode === 'defend') { const x = bankItem('defend', a.item); return x && { page: 'defend', what: defendItem(x), themes: x.game && x.ply ? cardThemes(x.game, x.ply) ?? [] : [] }; }
  const cut = a.item.lastIndexOf(':'), game = a.item.slice(0, cut), ply = Number(a.item.slice(cut + 1));
  if (cut < 1 || !Number.isInteger(ply)) return null;
  if (a.mode === 'guess') {
    const san = guessMoves(game);
    try {
      const c = new Chess();
      for (const s of san.slice(0, ply)) c.move(s);
      const before = c.fen();
      return { page: 'guess', what: guessItem(game, ply, before, c.move(san[ply]).lan) };
    } catch { return null; }
  }
  const m = sql('SELECT fen, best_line line FROM mistakes WHERE game_id = ? AND ply = ? -- all kinds: one position, by its own game').get(game, ply) as { fen: string; line: string | null } | undefined, best = m && (JSON.parse(m.line ?? '[]') as string[])[0];
  if (!m || !best) return null;

  const board = ownPosition(game, ply, m.fen, [best]);
  return { page: 'blind.diagram', what: { name: board.name, item: { ...board.item, rating: diagramRating(board.item.rating, TOLD) } }, themes: cardThemes(game, ply) ?? [], otherWay: true };
}

export function answer(a: ModeAnswer): { ok: boolean; first: boolean; moved: Moved[];  repeat: boolean } {
  const id = a.clientId?.slice(0, 80) || null;
  if (id) {
    const had = sql('SELECT id, ok, first FROM mode_answers WHERE client_id = ?').get(id) as { id: number; ok: number; first: number } | undefined;
    if (had) {
      const half = sql('SELECT id FROM attempts WHERE client_id = ?').pluck().get(`${id}.t`) as number | undefined;
      const moved = movedOf(half === undefined ? `m:${had.id}` : `a:${half}`);
      return { ok: !!had.ok, first: !!had.first, moved, repeat: !moved.length };
    }
  }
  let ok = a.ok, kind = a.kind ?? null;
  if (a.mode === 'two') { const x = bankItem('two', a.item); if (x) { kind = x.bad ? 'bad' : 'fine'; ok = a.choice === (x.bad ? 'loses' : 'both'); } }
  if (a.mode === 'tactic') { kind = a.item.startsWith('q') ? 'quiet' : 'tactic'; if (kind === 'quiet') ok = a.choice === 'none'; else if (a.choice === 'none') ok = false; }
  const first = !sql('SELECT 1 FROM mode_answers WHERE mode = ? AND item = ? LIMIT 1').get(a.mode, a.item);
  const ts = a.ts ?? Date.now();
  let moved: Moved[] = [], repeat = !first;
  db.transaction(() => {
    const row = sql('INSERT INTO mode_answers (client_id, ts, mode, item, kind, choice, ok, time_ms, loss, ref, first) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, ts, a.mode, a.item, kind, a.choice ?? null, ok ? 1 : 0, a.timeMs, a.loss ?? null, a.ref ?? null, first ? 1 : 0).lastInsertRowid;

    const p = a.mode === 'tactic' && kind === 'tactic' ? loadPuzzle(a.item.slice(1)) : null;
    if (p) { const r = recordAttempt({ track: 'tactic', puzzle: p.puzzle, solvePlies: p.solvePlies, success: ok, timeMs: a.timeMs, ts, clientId: id ? `${id}.t` : undefined }); moved = r.moved; repeat = !!r.repeat; }
    else if (first) {
      const x = asked(a);

      if (x && seenItem(x.what.name)) repeat = true;
      else if (x) moved = rateItem(x.what, { src: `m:${row}`, ts, score: ok ? (a.mode === 'blind' && a.choice === 'peek' ? 0.5 : 1) : 0, page: [x.page], themes: x.themes, otherWay: x.otherWay });
    }
  })();
  return { ok, first, moved, repeat };
}

const share = (mode: AnswerMode, kind: string): { n: number; right: number } => {
  const r = sql('SELECT COUNT(*) n, COALESCE(SUM(ok), 0) k FROM mode_answers WHERE mode = ? AND kind = ? AND first = 1').get(mode, kind) as { n: number; k: number };
  return { n: r.n, right: r.k };
};

export function modeNumbers(): ModeNumbers {
  const g = sql("SELECT COUNT(*) n, AVG(loss) loss, AVG(ref) ref FROM mode_answers WHERE mode = 'guess' AND loss IS NOT NULL").get() as { n: number; loss: number | null; ref: number | null };
  const last = sql('SELECT set_id, MAX(cycle) c FROM repeat_answers WHERE test = 0 AND set_id = (SELECT set_id FROM repeat_answers ORDER BY id DESC LIMIT 1)').get() as { set_id: number | null; c: number | null };
  return {
    tactic: { there: share('tactic', 'tactic'), quiet: share('tactic', 'quiet') },
    two: { loses: share('two', 'bad'), fine: share('two', 'fine') },
    guess: { moves: g.n, loss: g.loss, master: g.ref },
    repeat: last.set_id ? { set: last.set_id, round: last.c ?? 0 } : null,
  };
}

function fresh<T extends { id: string }>(items: readonly T[], mode: AnswerMode): T[] {
  const had = new Map((sql('SELECT item, MAX(ts) t FROM mode_answers WHERE mode = ? GROUP BY item').all(mode) as Array<{ item: string; t: number }>).map((r) => [r.item, r.t]));
  const left = items.filter((x) => !had.has(x.id));
  return left.length ? left : [...items].sort((a, b) => had.get(a.id)! - had.get(b.id)!).slice(0, Math.max(1, Math.floor(items.length / 4)));
}

const hard = new WeakMap<object, number>();
const level = <T extends object>(x: T, of: (x: T) => Named): number => { let v = hard.get(x); if (v === undefined) { v = itemRating(of(x)).rating; hard.set(x, v); } return v; };

const LOOK = 60;
const some = <T>(items: readonly T[], n: number): T[] => { const a = [...items]; for (let i = 0; i < Math.min(n, a.length); i++) { const j = i + Math.floor(Math.random() * (a.length - i)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); };

const nearHim = <T extends object>(items: readonly T[], section: string, of: (x: T) => Named): T | undefined =>
  pickOf(nearest(some(items, LOOK), getRating(section).rating, (x) => level(x, of), 5));

type After = ReturnType<typeof lookAfter>;
const looks = new WeakMap<QuietItem, After>();
const quietLook = (x: QuietItem): After => { let l = looks.get(x); if (!l) { l = lookAfter(x.fen, x.last); looks.set(x, l); } return l; };
const sideOf = (fen: string) => fen.split(' ')[1];
const LOOKS = 40;

export function nextTactic(flip = Math.random() < 0.5): TacticItem {
  const quiet = fresh(bank('quiet', false), 'tactic');
  let p = pickTacticPuzzle().puzzle, near: QuietItem[] = [];
  for (let k = 0; quiet.length && k < LOOKS; k++) {
    if (k) p = pickTacticPuzzle().puzzle;
    const like = lookAfter(p.fen, p.moves[0]), far = (x: QuietItem) => Math.abs(x.men - like.men) + Math.abs(x.no - like.no) / 2;
    near = quiet.filter((x) => { if (sideOf(x.fen) !== sideOf(p.fen) || far(x) > 6) return false; const l = quietLook(x); return l.up === like.up && l.takes === like.takes && l.check === like.check; })
      .sort((a, b) => far(a) - far(b)).slice(0, 8);
    if (near.length) break;
  }
  if (flip || !quiet.length) {
    return { id: `p${p.id}`, kind: 'tactic', fen: p.fen, setup: p.moves[0], line: p.moves.slice(1), puzzleId: p.id, rating: p.rating, gameUrl: p.gameUrl };
  }
  const x = pickOf(near.length ? near : quiet)!;
  return { id: x.id, kind: 'quiet', fen: x.fen, setup: x.last, line: [], good: goodMoves(x.lines) };
}

const OWN_SHARE = 0.6;
export function nextTwo(bad = Math.random() < 0.5): TwoQuestion | null {
  const of = (own: boolean) => bank('two', own).filter((x) => x.bad === bad);
  const own = of(true), general = of(false);
  const list = own.length && (!general.length || Math.random() < OWN_SHARE) ? own : general.length ? general : bank('two', false);
  const x = nearHim(fresh(list, 'two'), 'two', twoItem);
  return x ? asQuestion(x) : null;
}

export function asQuestion(x: TwoItem, turn = Math.random() < 0.5): TwoQuestion {
  const a = { uci: x.a[0], after: x.after.a, loses: false, cp: x.a[1] }, b = { uci: x.b[0], after: x.after.b, loses: x.bad, cp: x.b[1] };
  return { id: x.id, fen: x.fen, from: x.src, moves: turn ? [b, a] : [a, b], played: x.b[0], game: x.src === 'own' ? x.game : undefined, ply: x.src === 'own' ? x.ply : undefined };
}

const LEVEL = -50;

export function nextDefence(): DefendOwn | null {
  const all = bank('defend', true), had = new Set((sql("SELECT item FROM mode_answers WHERE mode = 'defend' AND ok = 1").all() as Array<{ item: string }>).map((r) => r.item));
  const x = nearHim(fresh(all.filter((i) => !had.has(i.id)), 'defend'), 'defend', defendItem);
  return x ? { id: x.id, fen: x.fen, setup: x.last, best: x.lines[0][0], level: x.lines[0][1] > LEVEL, his: x.his, game: x.game!, ply: x.ply! } : null;
}
export const defencesLeft = (): number => {
  const had = new Set((sql("SELECT item FROM mode_answers WHERE mode = 'defend' AND ok = 1").all() as Array<{ item: string }>).map((r) => r.item));
  return bank('defend', true).filter((i) => !had.has(i.id)).length;
};

export function nextBlindOwn(): BlindOwn | null {
  const rows = sql(`SELECT m.game_id game, m.ply, m.best_line line, m.fen, g.pgn FROM drill_cards c JOIN mistakes m ON c.ref = m.game_id || ':' || m.ply JOIN games g ON g.id = m.game_id
    WHERE c.kind = 'mistake' AND c.reps = 0 AND m.ply > 12 AND g.pgn IS NOT NULL AND c.ref NOT IN (SELECT item FROM mode_answers WHERE mode = 'blind') ORDER BY g.end_time DESC LIMIT 200 -- all kinds: the view drill_cards leaves out the games he does not train on`).all() as Array<{ game: string; ply: number; line: string | null; fen: string; pgn: string }>;

  const him = getRating('blind.diagram').rating, ahead4 = (r: { fen: string; line: string | null }) => { try { return diagramRating(estimateItem({ fen: r.fen, line: (JSON.parse(r.line ?? '[]') as string[]).slice(0, 1) }).rating, TOLD); } catch { return 9_999; } };
  const near = nearest(some(rows, 24), him, ahead4, 12);
  for (const r of near) {
    try {
      const c = new Chess(); c.loadPgn(r.pgn);
      const h = c.history({ verbose: true }), n = 2 + Math.floor(Math.random() * 5), from = r.ply - 1 - n;
      const best = (JSON.parse(r.line ?? '[]') as string[])[0];
      if (from < 0 || !h[r.ply - 1] || !best) continue;
      return { id: `${r.game}:${r.ply}`, fen: h[from].before, ahead: h.slice(from, r.ply - 1).map((m) => m.lan), best, game: r.game, ply: r.ply };
    } catch {  }
  }
  return null;
}

const GUESS = { elo: 2300, from: 50, to: 110 } as const;

const guessMoves = (id: string): string[] => String((masters()?.prepare('SELECT san FROM moves WHERE game_id = ?').get(id) as { san: string } | undefined)?.san ?? '').split(' ').filter(Boolean);

function gameLevel(g: Pick<GuessGame, 'san' | 'result'>): number {
  const c = new Chess(), all: number[] = [];
  const start = 18 + (g.result === '0-1' ? 1 : 0);
  try {
    for (let i = 0; i < g.san.length && i < start + 36; i++) {
      const before = i >= start && (i - start) % 6 === 0 ? c.fen() : null, m = c.move(g.san[i]);
      if (before) all.push(estimateItem({ fen: before, line: [m.lan] }).rating);
    }
  } catch {  }
  return all.sort((a, b) => a - b)[all.length >> 1] ?? 1_700;
}

function hisCodes(): string[] {
  const last = (sql('SELECT MAX(end_time) t FROM rated_games').get() as { t: number | null }).t ?? 0;
  return (sql('SELECT eco FROM rated_games WHERE eco IS NOT NULL AND end_time > ? GROUP BY eco ORDER BY COUNT(*) DESC LIMIT 12').all(last - 365 * 86_400) as Array<{ eco: string }>).map((r) => r.eco);
}

const guessed = (game: string): Guessed[] => (sql("SELECT item, loss, ref, kind FROM mode_answers WHERE mode = 'guess' AND item >= ? AND item < ? AND first = 1").all(`${game}:`, `${game};`) as Array<{ item: string; loss: number | null; ref: number | null; kind: string | null }>)
  .map((r) => ({ ply: Number(r.item.slice(game.length + 1)), his: r.loss, master: r.ref, same: r.kind === 'same' })).sort((x, y) => x.ply - y.ply);

export function nextGuess(id?: string): GuessGame | null {
  const m = masters();
  if (!m) return null;
  const COLS = 'SELECT id, white, black, result, event, year, eco, ply, white_elo w, black_elo b, engine FROM games /* -- all kinds: the master games, not his */';
  type Row = { id: string; white: string; black: string; result: string; event: string | null; year: number | null; eco: string | null; ply: number; w: number | null; b: number | null; engine: number };
  const full = (g: Row | undefined): GuessGame | null => {
    if (!g) return null;
    const san = guessMoves(g.id);
    try { const c = new Chess(); for (const s of san) c.move(s); } catch { return null; }
    return { id: g.id, white: g.white, black: g.black, result: g.result as '1-0' | '0-1', event: g.event, year: g.year, whiteElo: g.w, blackElo: g.b, san, done: guessed(g.id) };
  };
  if (id) { const g = m.prepare(`${COLS} WHERE id = ?`).get(id) as Row | undefined; return g && g.result !== '1/2-1/2' ? full(g) : null; }
  const good = (g: Row | undefined): g is Row => !!g && !g.engine && (g.result === '1-0' || g.result === '0-1') && (g.w ?? 0) >= GUESS.elo && (g.b ?? 0) >= GUESS.elo && g.ply >= GUESS.from && g.ply <= GUESS.to;
  const had = new Set((sql("SELECT DISTINCT substr(item, 1, instr(item, ':') - 1) g FROM mode_answers WHERE mode = 'guess'").all() as Array<{ g: string }>).map((r) => r.g));
  const max = (m.prepare('SELECT MAX(rowid) n FROM games -- all kinds: the master games, not his').get() as { n: number }).n, one = m.prepare(`${COLS} WHERE rowid = ?`), codes = new Set(hisCodes());
  let other: Row | undefined;
  const found: GuessGame[] = [];

  for (let k = 0; k < 6_000; k++) {
    const g = one.get(1 + Math.floor(Math.random() * max)) as Row | undefined;
    if (!good(g) || had.has(g.id)) continue;
    const his = codes.has(g.eco ?? '');
    if (!his) { other ??= g; continue; }
    const x = full(g);
    if (x) found.push(x);
    if (found.length >= 6) break;
  }

  return pickOf(nearest(found, getRating('guess').rating, gameLevel, 2)) ?? full(other);
}

export const REPEAT_SIZES = [100, 200, 300] as const;
export const TEST_SIZE = 20;
interface SetRow { id: number; name: string; spec: string; ids: string; tests: string | null; created_ts: number }

function draw(s: PuzzleSet, n: number, not: Set<string>): string[] {
  const out: string[] = [], { min, max } = setLevel(s, 0);
  const ix = puzzleIndex();
  if (ix) return ix.pick(s, min, max, n, not).map((p) => p.id);
  const { where, params } = setWhere(s), pivot = min + Math.random() * Math.max(1, max - min);

  const from = s.pool === 'failed' ? 'puzzles WHERE rating BETWEEN ? AND ?' : '(SELECT * FROM puzzles WHERE rating BETWEEN ? AND ? ORDER BY rating LIMIT 60000) WHERE 1';
  for (const [lo, hi] of [[pivot, max], [min, pivot]]) {
    if (out.length >= n) break;
    for (const r of db.prepare(`SELECT id FROM ${from} AND ${where} LIMIT ?`).all(lo, hi, ...params, n * 2) as Array<{ id: string }>) {
      if (out.length < n && !not.has(r.id) && !out.includes(r.id)) out.push(r.id);
    }
  }
  return out;
}

function freeName(name: string): string {
  const had = new Set((sql('SELECT name FROM repeat_sets').all() as Array<{ name: string }>).map((r) => r.name));
  let k = 2;
  if (!had.has(name)) return name;
  while (had.has(`${name} ${k}`)) k++;
  return `${name} ${k}`;
}

export function makeRepeat(o: { spec: string; size: number; name?: string; test?: boolean }): RepeatView {
  const s = parseSet(new URLSearchParams(o.spec)), unseen: PuzzleSet = { ...s, pool: 'new' }, fresh: PuzzleSet = { ...unseen, offset: undefined, ...setLevel(unseen, 0) };
  const first = o.test === false ? null : draw(fresh, TEST_SIZE, new Set()), ids = draw((s.pool ?? 'new') === 'new' ? fresh : s, o.size, new Set(first ?? []));
  const kind = s.pool === 'failed' ? 'puzzles you failed before' : s.pool === 'all' ? 'puzzles' : 'new puzzles', all = ids.length + (s.pool === 'failed' ? 0 : first?.length ?? 0);
  if (all < 10) throw new NoPuzzle(`Only ${all} ${kind} fit. Take something out.`);
  if (first && (first.length < TEST_SIZE || ids.length < 10)) throw new NoPuzzle(`There are not enough new puzzles of this kind to see whether it helps. Turn that off, or take something out.`);
  const id = Number(sql('INSERT INTO repeat_sets (name, spec, ids, tests, created_ts) VALUES (?, ?, ?, ?, ?)')
    .run(freeName((o.name?.trim() || setName(s)).slice(0, 60)), setQuery(fresh), JSON.stringify(ids), first ? JSON.stringify({ 0: first }) : null, Date.now()).lastInsertRowid);
  return repeatView(id)!;
}
export const dropRepeat = (id: number): void => { db.transaction(() => { sql('DELETE FROM repeat_answers WHERE set_id = ?').run(id); sql('DELETE FROM repeat_sets WHERE id = ?').run(id); })(); };

function stages(row: SetRow): { stages: RepeatStage[]; size: number } {
  const size = (JSON.parse(row.ids) as string[]).length, tests = row.tests ? JSON.parse(row.tests) as Record<string, string[]> : null;
  const sums = sql('SELECT cycle, test, COUNT(*) n, SUM(ok) k, SUM(time_ms) ms FROM repeat_answers WHERE set_id = ? GROUP BY cycle, test').all(row.id) as Array<{ cycle: number; test: number; n: number; k: number; ms: number }>;
  const of = (cycle: number, test: 0 | 1, all: number): RepeatStage => { const r = sums.find((x) => x.cycle === cycle && x.test === test); return { round: cycle, test: test === 1, size: all, done: r?.n ?? 0, right: r?.k ?? 0, ms: r?.ms ?? 0 }; };
  const out: RepeatStage[] = [], last = Math.max(0, ...sums.filter((x) => !x.test).map((x) => x.cycle), ...Object.keys(tests ?? {}).map(Number));
  for (let c = 0; c <= last; c++) {
    if (c > 0) out.push(of(c, 0, size));
    if (tests?.[c]) out.push(of(c, 1, tests[c].length));
  }
  return { stages: out, size };
}
const open = (s: RepeatStage) => s.done < s.size;

export function repeatView(id: number): RepeatView | null {
  const row = sql('SELECT * FROM repeat_sets WHERE id = ?').get(id) as SetRow | undefined;
  if (!row) return null;
  const s = stages(row), rounds = s.stages.filter((x) => !x.test).length;

  const now = s.stages.find((x) => open(x) && (!x.test || x.round === rounds)) ?? null;
  return { id: row.id, name: row.name, spec: row.spec, size: s.size, stages: s.stages, now, rounds, tested: row.tests !== null, canTest: row.tests !== null && !now && rounds > 0 && !s.stages.some((x) => x.test && x.round === rounds) };
}
export const repeatSets = (): RepeatView[] => (sql('SELECT id FROM repeat_sets s ORDER BY COALESCE((SELECT MAX(ts) FROM repeat_answers a WHERE a.set_id = s.id), s.created_ts) DESC').all() as Array<{ id: number }>).map((r) => repeatView(r.id)!);

export function repeatItems(id: number, round: number, test: boolean): RepeatItem[] {
  const row = sql('SELECT * FROM repeat_sets WHERE id = ?').get(id) as SetRow | undefined;
  if (!row) return [];
  let tests = row.tests ? JSON.parse(row.tests) as Record<string, string[]> : null;
  const ids = JSON.parse(row.ids) as string[];
  if (test && tests && !tests[round] && round > 0) {
    const used = new Set([...ids, ...Object.values(tests).flat()]);
    const more = draw(parseSet(new URLSearchParams(row.spec)), TEST_SIZE, used);
    if (more.length < TEST_SIZE) return [];
    tests = { ...tests, [round]: more };
    sql('UPDATE repeat_sets SET tests = ? WHERE id = ?').run(JSON.stringify(tests), id);
  }
  const had = new Set((sql('SELECT puzzle_id p FROM repeat_answers WHERE set_id = ? AND cycle = ? AND test = ?').all(id, round, test ? 1 : 0) as Array<{ p: string }>).map((r) => r.p));

  const turn = (x: string) => { let h = 2166136261 ^ (round * 7919); for (const c of x) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
  return (test ? tests?.[round] ?? [] : ids).filter((x) => !had.has(x)).sort((a, b) => turn(a) - turn(b)).flatMap((x) => {
    const p = loadPuzzle(x)?.puzzle;
    return p ? [{ id: p.id, fen: p.fen, moves: p.moves, rating: p.rating }] : [];
  });
}

export function repeatAnswer(a: { set: number; round: number; test: boolean; puzzleId: string; ok: boolean; timeMs: number; ts?: number; clientId?: string }): RepeatView | null {
  const p = loadPuzzle(a.puzzleId)?.puzzle, row = sql('SELECT 1 FROM repeat_sets WHERE id = ?').get(a.set);
  if (!p || !row) return null;
  const ts = a.ts ?? Date.now(), id = a.clientId?.slice(0, 80) || null;
  db.transaction(() => {
    const r = sql('INSERT OR IGNORE INTO repeat_answers (client_id, set_id, cycle, test, puzzle_id, ok, time_ms, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, a.set, a.round, a.test ? 1 : 0, p.id, a.ok ? 1 : 0, a.timeMs, ts);
    const again = r.changes && sql('SELECT 1 FROM attempts WHERE puzzle_id = ? LIMIT 1').get(p.id);
    if (r.changes) sql(`INSERT INTO attempts (track, puzzle_id, success, time_ms, ts, puzzle_rating, themes, piece_count, client_id, rated, repeat) VALUES ('repeat', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`)
      .run(p.id, a.ok ? 1 : 0, a.timeMs, ts, p.rating, p.themes.join(' '), p.pieceCount, id ? `${id}.r` : null, again ? 1 : 0);
  })();
  return repeatView(a.set);
}

