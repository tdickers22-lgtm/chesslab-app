import { db } from '../db/index';
import { convertTargets, currentRapidRating } from '../model/points';
import { convertItem, ownPosition, type Named } from '../model/itemEstimates';
import { getRating, itemRating, nearest, seenItem } from '../model/ratings';
import { endgamePage, FAMILIES, familyById, familySection, type DeckId, type EndgameFamily, type EndgameGoal, type EndgameTask, type FamilyNumbers } from '../../shared/endgames';
import { bankItem, bankNamed, dealt, familyItems, familyOf, masterItems, parseBankRef, type BankItem } from './bank';
import { men, type Know } from './know';
import { ownRef, resolveRef, type ResolvedRef } from './own';
import { valueOf } from './rule';

const DAY = 86_400_000;

export const BACK_DAYS = [1, 3, 8];

const seenNames = (): Set<string> => new Set(db.prepare("SELECT id FROM rating_items WHERE id >= 'e:' AND id < 'e;'").pluck().all() as string[]);
const pickOne = <T>(x: readonly T[]): T => x[Math.floor(Math.random() * x.length)];
const side = (fen: string): 'white' | 'black' => (fen.split(' ')[1] === 'b' ? 'black' : 'white');

export function bankTask(x: BankItem, page: string, way = Math.floor(Math.random() * 4), o: { back?: boolean; seen?: boolean } = {}): EndgameTask {
  const f = familyOf(x), d = dealt(x, way);
  return {
    ref: `${x.id}.${way}`, page, family: f.id, label: f.label, goal: x.goal, fen: d.fen,
    side: x.goal === 'J' ? side(d.fen) : d.side, rating: Math.round(itemRating(bankNamed(x)).rating), rule: f.rule, by: men(d.fen) > 5 ? 'engine' : 'tables',
    ...o, ...((x.goal === 'J' || x.goal === 'M') && { won: x.answer === 1, strong: d.side }), best: x.dist || x.len,
  };
}

interface Due { item: string; way: number }
const dueOf = (families: readonly EndgameFamily[], now: number): Due[] => {
  const on = new Set(families.map((f) => f.id));
  return (db.prepare('SELECT item, way, family FROM endgame_items WHERE due IS NOT NULL AND due <= ? ORDER BY due').all(now) as Array<Due & { family: string }>).filter((x) => on.has(x.family) && bankItem(x.item));
};

function family(id: string, families: readonly EndgameFamily[], rookShare: number): EndgameFamily {
  let from = families.filter((f) => familyItems(f.id).length > 0);
  if (id === 'mixed') from = Math.random() * 100 < rookShare ? from.filter((f) => f.group === 'rook') : from.filter((f) => f.group !== 'rook');
  if (!from.length) from = [...families];
  if (from.length > 4 && Math.random() < 0.5) return pickOne(from.map((f) => [getRating(familySection(f.id)).rating, f] as const).sort((a, b) => a[0] - b[0]).slice(0, Math.max(3, Math.round(from.length / 5))))[1];
  return pickOne(from);
}

function fresh(f: EndgameFamily, not: ReadonlySet<string>): { x: BankItem; seen: boolean } | null {
  const all = familyItems(f.id).filter((x) => !not.has(x.id)), had = seenNames(), left = all.filter((x) => !had.has(`e:${x.id}`)), from = left.length ? left : all;
  if (!from.length) return null;
  const near = nearest(from, getRating(familySection(f.id)).rating, (x) => (left.length ? x.est : itemRating(bankNamed(x)).rating), 12);
  return { x: pickOne(near), seen: !left.length };
}

export function endingTags(fen: string): string[] {
  const key = [...new Set(fen.split(' ')[0].toLowerCase().replace(/[^qrbn]/g, ''))].sort().join('');
  const tag = { '': 'pawnEndgame', r: 'rookEndgame', b: 'bishopEndgame', n: 'knightEndgame', q: 'queenEndgame', qr: 'queenRookEndgame' }[key];
  return tag ? [tag] : [];
}
export interface OwnEnding { ref: string; gameId: string; ply: number; fen: string; line: string | null; cp: number; truth: string | null }

export function ownEndings(): OwnEnding[] {
  const rows = db.prepare(`SELECT m.game_id gameId, m.ply, m.fen, m.best_line line, m.eval_before cp, t.truth
    FROM rated_mistakes m JOIN games g ON g.id = m.game_id LEFT JOIN endgame_own t ON t.ref = m.game_id || ':' || m.ply
    WHERE g.time_class IS NOT 'bullet' AND m.phase = 'endgame' ORDER BY g.end_time DESC`).all() as Array<Omit<OwnEnding, 'ref'>>;
  const had = new Set<string>();
  return rows.filter((r) => men(r.fen) <= 7 && !had.has(r.fen) && had.add(r.fen)).map((r) => ({ ...r, ref: `${r.gameId}:${r.ply}` }));
}

const guess = (cp: number): string => (cp > 120 ? 'W' : cp > -120 ? 'H' : 'lost');
export const ownDeck = (id: 'wins' | 'draws', all: readonly OwnEnding[] = ownEndings()): OwnEnding[] => { const want = id === 'wins' ? 'W' : 'H'; return all.filter((x) => (x.truth ?? guess(x.cp)) === want); };

export async function truthOf(fen: string, know: Know): Promise<{ truth: string; by: string }> {
  const t = await know.table(fen);
  if (t) { const v = valueOf(t.category); return { truth: v === 1 ? 'W' : v === 0 ? 'H' : 'lost', by: 'tables' }; }
  const { cp } = await know.search(fen);
  return { truth: cp >= 200 ? 'W' : Math.abs(cp) <= 40 ? 'H' : cp <= -200 ? 'lost' : 'open', by: 'engine' };
}
async function ownTruth(ref: string, fen: string, know: Know): Promise<string> {
  const had = db.prepare('SELECT truth FROM endgame_own WHERE ref = ?').pluck().get(ref) as string | undefined;
  if (had) return had;
  const t = await truthOf(fen, know);
  db.prepare('INSERT OR REPLACE INTO endgame_own (ref, truth, by, ts) VALUES (?, ?, ?, ?)').run(ref, t.truth, t.by, Date.now());
  return t.truth;
}

export function ownNamed(gameId: string, ply: number, fen: string, line: string | null): Named {
  let l: string[] = [];
  try { l = JSON.parse(line || '[]'); } catch {  }
  return ownPosition(gameId, ply, fen, l.slice(0, 5));
}

const from = (r: ResolvedRef): EndgameTask['from'] => ({ game: r.gameId, ply: r.startPly, url: r.gameUrl, opponent: r.oppName, year: r.ts ? String(new Date(r.ts * 1000).getFullYear()) : null, played: r.movePlayed });

async function ownTask(ref: string, page: 'wins' | 'draws' | 'own', know: Know): Promise<EndgameTask | null> {
  const at = ownRef(ref), r = at && resolveRef(ref);
  if (!r) return null;
  const truth = await ownTruth(ref, r.fen, know), goal: EndgameGoal | null = truth === 'W' ? 'W' : truth === 'H' ? 'H' : null;
  const row = db.prepare('SELECT best_line FROM mistakes WHERE game_id = ? AND ply = ? -- all kinds: one position, by its own game').pluck().get(r.gameId, r.ply) as string | undefined;
  const what = ownNamed(r.gameId, r.ply, r.fen, row ?? null);
  if (!goal || (page !== 'own' && (page === 'wins') !== (goal === 'W'))) return null;
  return { ref, page: goal === 'W' ? 'wins' : 'draws', family: null, label: 'Your game', goal, fen: r.fen, side: r.side, rating: Math.round(itemRating(what).rating), rule: null, by: men(r.fen) <= 5 ? 'tables' : 'engine', seen: seenItem(what.name), from: from(r) };
}
function convertTask(ref: string): EndgameTask | null {
  const r = resolveRef(ref);
  if (!r) return null;
  const what = convertItem(r.gameId, r.ply);
  return { ref, page: 'convert', family: null, label: 'Your game', goal: 'W', fen: r.fen, side: r.side, rating: Math.round(itemRating(what).rating), rule: null, by: 'engine', seen: seenItem(what.name), from: { ...from(r), up: r.evalBefore } };
}
export const masterNamed = (x: { id: string; est: number }): Named => bankNamed(x);
function masterTask(id: string): EndgameTask | null {
  const x = masterItems().get(id);
  if (!x) return null;
  return { ref: `m.${id}`, page: 'master', family: null, label: 'Master game', goal: x.goal, fen: x.fen, side: side(x.fen), rating: Math.round(itemRating(masterNamed(x)).rating), rule: null, by: men(x.fen) <= 5 ? 'tables' : 'engine', seen: seenItem(`e:${x.id}`), from: { players: x.players, event: x.event, year: x.year, played: x.played } };
}

async function deck(id: DeckId, not: ReadonlySet<string>, know: Know): Promise<EndgameTask | null> {
  const level = getRating(`endgame.${id}`).rating;
  if (id === 'convert') {
    const all = convertTargets().map((t) => ({ ref: `${t.gameId}:${t.ply}`, had: seenItem(convertItem(t.gameId, t.ply).name) })).filter((x) => !not.has(x.ref));
    for (const x of [...all.filter((y) => !y.had), ...all.filter((y) => y.had)]) { const t = convertTask(x.ref); if (t) return t; }
    return null;
  }
  if (id === 'master') {
    const all = [...masterItems().values()].filter((x) => !not.has(`m.${x.id}`)), left = all.filter((x) => !seenItem(`e:${x.id}`));
    const near = nearest(left.length ? left : all, level, (x) => itemRating(masterNamed(x)).rating, 8);
    return near.length ? masterTask(pickOne(near).id) : null;
  }
  const all = ownDeck(id).filter((x) => !not.has(x.ref)).map((x) => ({ x, what: ownNamed(x.gameId, x.ply, x.fen, x.line) })), left = all.filter((y) => !seenItem(y.what.name));

  for (const y of nearest(left.length ? left : all, level, (z) => itemRating(z.what).rating, 12)) { const t = await ownTask(y.x.ref, id, know); if (t) return t; }
  return null;
}

export function sparEnding(family: string): { fen: string; side: 'white' | 'black'; label: string } | null {
  const played = (id: string) => familyItems(id).filter((x) => x.goal === 'W' || x.goal === 'H');
  const one = familyById(family), from = (one ? [one] : FAMILIES).filter((f) => played(f.id).length > 0);
  if (!from.length) return null;
  const f = pickOne(from), x = pickOne(nearest(played(f.id), getRating(familySection(f.id)).rating, (y) => y.est, 12)), d = dealt(x, Math.floor(Math.random() * 4));
  return { fen: d.fen, side: d.side, label: f.label };
}

export async function nextTask(page: string, o: { ref?: string; not?: readonly string[]; rookShare: number; now?: number }, know: Know): Promise<EndgameTask | null> {
  if (o.ref) {
    const b = parseBankRef(o.ref);
    if (b) return bankTask(b.item, page, b.way, { seen: seenItem(`e:${b.item.id}`) });
    if (o.ref.startsWith('m.')) return masterTask(o.ref.slice(2));
    return page === 'convert' ? convertTask(o.ref) : ownTask(o.ref, page === 'wins' || page === 'draws' ? page : 'own', know);
  }
  const p = endgamePage(page), not = new Set(o.not ?? []);
  if (!p) return null;
  if (p.kind === 'deck') return deck(p.id, not, know);
  const ids = new Set([...not].map((r) => r.split('.')[0]));
  const due = dueOf(p.families, o.now ?? Date.now()).find((d) => !ids.has(d.item));
  if (due) return bankTask(bankItem(due.item)!, page, due.way, { back: true, seen: true });
  for (let k = 0; k < 6; k++) { const got = fresh(family(p.id, p.families, o.rookShare), ids); if (got) return bankTask(got.x, page, undefined, { seen: got.seen }); }
  const any = fresh(p.families[0], new Set());
  return any ? bankTask(any.x, page, undefined, { seen: any.seen }) : null;
}

export function schedule(x: BankItem, way: number, ok: boolean, now: number): void {
  const had = db.prepare('SELECT step FROM endgame_items WHERE item = ?').get(x.id) as { step: number } | undefined;
  if (!had && ok) return;
  const step = ok ? had!.step + 1 : 0, days = BACK_DAYS[step];
  db.prepare(`INSERT INTO endgame_items (item, family, way, step, due, misses, ts) VALUES (@item, @family, @way, @step, @due, @miss, @now)
    ON CONFLICT(item) DO UPDATE SET way = @way, step = @step, due = @due, misses = misses + @miss, ts = @now`)
    .run({ item: x.id, family: x.family, way: way ^ 3, step, due: days ? now + days * DAY : null, miss: ok ? 0 : 1, now });
}

export function familyNumbers(now = Date.now()): Record<string, FamilyNumbers> {
  const out: Record<string, FamilyNumbers> = {};
  const due = db.prepare('SELECT family, COUNT(*) n FROM endgame_items WHERE due IS NOT NULL AND due <= ? GROUP BY family').all(now) as Array<{ family: string; n: number }>;
  const last = db.prepare('SELECT ok FROM endgame_attempts WHERE family = ? ORDER BY ts DESC, id DESC LIMIT 10').pluck();
  for (const f of FAMILIES) out[f.id] = { n: familyItems(f.id).length, due: due.find((d) => d.family === f.id)?.n ?? 0, last: (last.all(f.id) as Array<0 | 1>).reverse() };
  return out;
}
export const hisElo = (): number => currentRapidRating() + 300;
