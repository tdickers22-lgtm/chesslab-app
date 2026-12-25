import { db, getMeta, setMeta } from '../db/index';
import { currentRapidRating } from '../model/session/context';
import { addCard } from '../model/srs';
import { buildLines, MIN_GAMES, type Added, type Line, type MasterReply, type Pick } from './build';
import { loadScores, LOOKED, verdict, type Scores } from './evals';
import { gamesCount, openingGames, type OpeningGames } from './games';
import { posKey, type Color } from './tree';
import { putBack } from './schema';

export const COLORS: readonly Color[] = ['white', 'black'];

export const MIN_COLOR = 20;

export const EVERY = 50;
const KEEP_UNDO = 3;

export type Reason = 'first' | 'games' | 'asked' | 'own' | 'checked';
export interface Built { ts: number; reason: Reason;  from: number; games: number; white: number; black: number }
export const built = (): Built | null => { try { return JSON.parse(getMeta('openings_built') || 'null') as Built | null; } catch { return null; } };

export const onHold = (): boolean => getMeta('openings_hold') === '1';

export const cardRef = (color: Color, key: string): string => `${color}|${key}`;
export interface CardData { color: Color; uci: string; san: string;  moves: Pick[]; line: string[]; n: number }

export function choices(color: Color): Map<string, Pick> {
  return new Map((db.prepare('SELECT pos, move, san FROM opening_choices WHERE color = ?').all(color) as Array<Pick & { pos: string }>).map((c) => [c.pos, { move: c.move, san: c.san }]));
}
export function choose(color: Color, key: string, pick: Pick | null): void {
  if (!pick) db.prepare('DELETE FROM opening_choices WHERE color = ? AND pos = ?').run(color, key);
  else db.prepare('INSERT OR REPLACE INTO opening_choices (color, pos, move, san, ts) VALUES (?, ?, ?, ?, ?)').run(color, key, pick.move, pick.san, Date.now());
}
const added = (color: Color): Added[] => db.prepare("SELECT fen, move, san FROM repertoire_moves WHERE color = ? AND source = 'import' ORDER BY id").all(color) as Added[];

function writeLines(color: Color, lines: readonly Line[]): void {
  db.prepare("UPDATE repertoire_moves SET active = 0 WHERE color = ? AND source IN ('seed', 'import')").run(color);
  db.prepare("DELETE FROM repertoire_moves WHERE color = ? AND source NOT IN ('seed', 'import')").run(color);
  const own = new Map((db.prepare("SELECT id, fen, move FROM repertoire_moves WHERE color = ? AND source = 'import'").all(color) as Array<{ id: number; fen: string; move: string }>).map((r) => [`${posKey(r.fen)}|${r.move}`, r.id]));
  const put = db.prepare(`INSERT INTO repertoire_moves (color, fen, move, san, parent_fen, source, created, active, n, share, loss, nodes, mark)
    VALUES (@color, @fen, @move, @san, @parent_fen, @source, @created, 1, @n, @share, @loss, @nodes, @mark)`);
  const mark = db.prepare('UPDATE repertoire_moves SET active = 1, n = @n, share = @share, loss = @loss, nodes = @nodes, mark = @mark WHERE id = @id');
  const created = Date.now();
  for (const l of lines) {
    const id = l.source === 'import' ? own.get(`${posKey(l.fen)}|${l.move}`) : undefined;
    if (id !== undefined) mark.run({ id, n: l.n, share: l.share, loss: l.loss, nodes: l.nodes, mark: l.mark });
    else put.run({ ...l, created });
  }
}

export interface Asked { key: string; fen: string; line: string[]; n: number; moves: Pick[];  ready: boolean }

export function askedIn(color: Color, lines: readonly Line[]): Asked[] {
  const me = color === 'white' ? 'w' : 'b', at = new Map<string, Line[]>();
  for (const l of lines) { const key = posKey(l.fen); if (key.split(' ')[1] === me) (at.get(key) ?? at.set(key, []).get(key)!).push(l); }
  return [...at].map(([key, ls]) => ({
    key, fen: ls[0].fen, line: ls[0].path, n: ls.reduce((s, l) => s + l.n, 0), moves: ls.map((l) => ({ move: l.move, san: l.san })),
    ready: ls.every((l) => l.mark !== 'better' && (l.source === 'choice' || l.source === 'import' || (l.loss !== null && l.nodes >= LOOKED && (l.mark === 'costly' || verdict(l) === 'sound')))),
    kept: ls.some((l) => l.source === 'choice' || l.source === 'import'),
  })).map(({ kept, ...a }) => ({ ...a, n: kept ? Math.max(a.n, MIN_GAMES) : a.n }));
}

export interface CardChange { made: number; kept: number; again: number; parked: number }
export function writeCards(color: Color, asked: readonly Asked[]): CardChange {
  const out: CardChange = { made: 0, kept: 0, again: 0, parked: 0 };
  const cards = new Map((db.prepare("SELECT id, ref, data, retired FROM srs_cards WHERE kind = 'opening' AND ref LIKE ?").all(`${color}|%`) as Array<{ id: number; ref: string; data: string; retired: number }>).map((c) => [c.ref, c]));
  const same = db.prepare('UPDATE srs_cards SET fen = ?, data = ?, retired = CASE retired WHEN 2 THEN 0 ELSE retired END WHERE id = ?');
  const again = db.prepare(`UPDATE srs_cards SET fen = ?, data = ?, due = ?, stability = 0, difficulty = 0, reps = 0, lapses = 0, state = 0,
    last_review = NULL, introduced_at = NULL, streak = 0, retired = 0 WHERE id = ?`);
  for (const a of asked) {
    if (a.n < MIN_GAMES) continue;
    const ref = cardRef(color, a.key), had = cards.get(ref);
    let old: Partial<CardData> = {};
    if (had) try { old = JSON.parse(had.data) as Partial<CardData>; } catch {  }
    const learned = a.moves.find((m) => m.move === old.uci);

    if (!a.ready && !learned) continue;
    const first = learned ?? a.moves[0], data = JSON.stringify({ color, uci: first.move, san: first.san, moves: a.moves, line: a.line, n: a.n } satisfies CardData);
    cards.delete(ref);
    if (!had) { addCard('opening', ref, a.fen, JSON.parse(data) as object); out.made++; }
    else if (learned) { same.run(a.fen, data, had.id); out.kept++; }
    else { again.run(a.fen, data, Date.now(), had.id); out.again++; }
  }
  const park = db.prepare('UPDATE srs_cards SET retired = 2 WHERE id = ?');
  for (const c of cards.values()) if (c.retired === 0) { park.run(c.id); out.parked++; }
  return out;
}

function remember(reason: Reason): void {
  const moves = db.prepare('SELECT * FROM repertoire_moves ORDER BY id').all(), cards = db.prepare("SELECT * FROM srs_cards WHERE kind = 'opening' ORDER BY id").all();
  if (!moves.length && !cards.length) return;
  db.prepare('INSERT INTO opening_undo (ts, reason, moves, cards) VALUES (?, ?, ?, ?)').run(Date.now(), reason, JSON.stringify(moves), JSON.stringify(cards));

  db.prepare('DELETE FROM opening_undo WHERE id NOT IN (SELECT id FROM opening_undo ORDER BY id DESC LIMIT ?) AND id <> (SELECT MIN(id) FROM opening_undo)').run(KEEP_UNDO);
}

type Masters = (color: Color, sans: string[]) => Promise<MasterReply[] | null>;
let masters: Masters | undefined;

export const useMasters = (m: Masters | undefined): void => { masters = m; };

let scored: { stamp: string; scores: Promise<Scores> } | null = null;
export const scoresOf = (g: OpeningGames): Promise<Scores> => {
  const rating = currentRapidRating(), looked = db.prepare("SELECT COUNT(*) || ':' || COALESCE(SUM(nodes), 0) FROM opening_evals").pluck().get() as string;
  const stamp = `${g.stamp}|${looked}|${rating}`;
  if (scored?.stamp !== stamp) scored = { stamp, scores: loadScores(g, rating) };
  return scored.scores;
};

export async function linesFor(color: Color, g: OpeningGames): Promise<Line[]> {
  return buildLines({ color, games: g[color], scores: await scoresOf(g), choices: choices(color), added: added(color), masters: masters && ((sans) => masters!(color, sans)) });
}

let running: Promise<unknown> = Promise.resolve();

export function build(reason: Reason): Promise<{ built: Built; cards: Record<Color, CardChange> }> {
  const run = running.then(async () => {
    const g = await openingGames(), made = new Map<Color, Line[]>();
    for (const color of COLORS) made.set(color, g.games.filter((x) => x.color === color).length >= MIN_COLOR || added(color).length ? await linesFor(color, g) : []);
    const cards = {} as Record<Color, CardChange>;
    const had = built(), own = (reason === 'own' || reason === 'checked') && had, ts = Date.now();

    const now: Built = { ts, reason, from: own ? own.from : ts, games: own ? own.games : gamesCount(), white: made.get('white')!.length, black: made.get('black')!.length };
    db.transaction(() => {
      if (reason === 'first' || reason === 'games' || reason === 'asked') remember(reason);
      for (const color of COLORS) { writeLines(color, made.get(color)!); cards[color] = writeCards(color, askedIn(color, made.get(color)!)); }

      db.prepare("UPDATE srs_cards SET retired = 2 WHERE kind = 'opening' AND retired = 0 AND ref NOT LIKE 'white|%' AND ref NOT LIKE 'black|%'").run();
      setMeta('openings_built', JSON.stringify(now));
      if (reason === 'asked') setMeta('openings_hold', '');
    })();
    changed();
    return { built: now, cards };
  });
  running = run.catch(() => undefined);
  return run;
}

export function undoable(): { id: number; ts: number; reason: string } | null {
  return (db.prepare('SELECT id, ts, reason FROM opening_undo ORDER BY id DESC LIMIT 1').get() as { id: number; ts: number; reason: string } | undefined) ?? null;
}

export function undo(): boolean {
  const last = undoable();
  if (!last || !putBack(db, last.id)) return false;
  setMeta('openings_hold', '1');
  changed();
  return true;
}

let version = 0;
const listeners = new Set<() => void>();

export const linesVersion = (): number => version;
export function changed(): void { version++; for (const f of listeners) f(); }
export const onChange = (f: () => void): (() => void) => { listeners.add(f); return () => listeners.delete(f); };

export function buildDue(): Reason | null {
  if (onHold()) return null;
  const was = built(), n = gamesCount();
  if (!was) return enough() ? 'first' : null;
  return Math.abs(n - was.games) >= EVERY ? 'games' : null;
}
const perColor = () => db.prepare("SELECT color, COUNT(*) n FROM rated_games WHERE time_class IN ('rapid','blitz') AND pgn IS NOT NULL GROUP BY color").all() as Array<{ color: Color; n: number }>;
export function gamesAs(): Record<Color, number> { const out = { white: 0, black: 0 }; for (const r of perColor()) out[r.color] = r.n; return out; }
export const enough = (): boolean => { const g = gamesAs(); return g.white >= MIN_COLOR || g.black >= MIN_COLOR; };
