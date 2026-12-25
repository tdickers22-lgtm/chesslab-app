import { parentPort } from 'node:worker_threads';
import Database from 'better-sqlite3';
import type { MasterCollection, MasterFound, MasterNext, MasterOrder, MasterPlan, MasterQuery, MasterRow, MasterStatus, Understood } from '../../shared/masters';
import { namedOpenings, type Named } from '../repertoire/openingList';
import { readBox } from './ask';
import { followUps } from '../repertoire/follow';
import { masters, searchGames } from './index';
import { ecoNumber, ENGINES, findIndex, firstFrom, KINDS, ORDERED, plainSan, RESULT, type Columns } from './indexFile';
import { findNames, namesIndex, plainName, type Found, type NameRow, type Names } from './names';

interface Index { cols: Columns; n: number; names: Names; tags: Array<{ tag: string; n: number }>; signs: string[];  openings: Map<string, number>; meta: Record<string, string> }
let index: Index | null | undefined;
function load(): Index | null {
  if (index !== undefined) return index;
  const m = masters(), at = m && findIndex(m);
  if (!at || 'why' in at) return (index = null);
  const d = new Database(at.file, { readonly: true });
  const col = d.prepare('SELECT data FROM cols WHERE name = ?').pluck();

  const cols = Object.fromEntries(Object.entries(KINDS).map(([k, K]) => { const b = col.get(k) as Buffer; return [k, new K(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)]; })) as unknown as Columns;
  const meta = Object.fromEntries((d.prepare('SELECT key, value FROM meta').all() as Array<{ key: string; value: string }>).map((r) => [r.key, r.value]));
  index = {
    cols, n: cols.row.length, meta, signs: meta.signs.split('\n'), openings: new Map(d.prepare('SELECT moves, n FROM openings').raw().all() as Array<[string, number]>), names: namesIndex(d.prepare('SELECT id, plain, n FROM names').all() as NameRow[]), tags: d.prepare('SELECT tag, n FROM tags').all() as Index['tags'],
  };
  d.close();
  return index;
}

const db = () => masters()!;
let sanOf: Database.Statement | null = null;
const san = (x: Index, i: number): string => plainSan((sanOf ??= db().prepare('SELECT san FROM moves WHERE rowid = ?').pluck()).get(x.cols.row[i]) as string);
const from = (x: Index, text: string, lo = 0): number => firstFrom(x.signs, x.n, (i) => san(x, i), text, lo);

function begins(x: Index, moves: readonly string[]): { lo: number; hi: number; rest: string | null } {
  const text = moves.map(plainSan).join(' ');
  if (!text) return { lo: 0, hi: x.n, rest: null };
  if (text.length >= ORDERED) { const head = text.slice(0, ORDERED); return { lo: from(x, head), hi: from(x, `${head}\uffff`), rest: text }; }

  const lo = from(x, text), hi = from(x, `${text}!`, lo);
  return { lo, hi, rest: null };
}

const plainWords = (s: string): string[] => plainName(`${s.replace(/[:,]/g, ' ').replace(/['\u2019]/g, '')},`).replace(',', '').split(/[\s-]+/).filter(Boolean).map((w) => (w === 'defence' ? 'defense' : w));
const SMALL = new Set(['defense', 'game', 'opening', 'variation', 'attack', 'gambit', 'system']);
const heart = (words: readonly string[]): string => words.filter((w) => !SMALL.has(w)).sort().join(' ');
let openings: Array<Named & { words: Set<string>; whole: Set<string> }> | null = null;
const asked = new Map<string, { name: string; moves: string[]; whole: boolean } | null>();
function findOpening(said: string): { name: string; moves: string[]; whole: boolean } | null {
  const had = asked.get(said);
  if (had !== undefined) return had;
  openings ??= namedOpenings().map((o) => {
    const parts = o.name.split(/[:,]/).map(plainWords), all = [...parts, parts.slice(0, 2).flat(), parts.flat()];
    return { ...o, words: new Set(parts.flat()), whole: new Set(all.flatMap((w) => [[...w].sort().join(' '), heart(w)]).filter(Boolean)) };
  });
  const words = plainWords(said), all = [...words].sort().join(' '), core = heart(words), x = load();
  const same = (w: string, o: Set<string>) => o.has(w) || (w.length >= 4 && [...o].some((y) => y.startsWith(w)));
  const hits = words.some((w) => w.length > 2) ? openings.filter((o) => words.every((w) => same(w, o.words))) : [];
  const whole = hits.filter((o) => o.whole.has(all)), near = whole.length ? whole : hits.filter((o) => core && o.whole.has(core));
  const games = (o: Named) => x?.openings.get(o.moves.join(' ')) ?? 0;
  const best = [...(near.length ? near : hits)].sort((a, b) => games(b) - games(a) || a.moves.length - b.moves.length)[0];
  const out = best ? { name: best.name, moves: best.moves, whole: near.length > 0 } : null;
  if (asked.size > 2_000) asked.clear();
  asked.set(said, out);
  return out;
}

const META = 'SELECT id, white, black, result, event, site, date, year, eco, ply, white_elo whiteElo, black_elo blackElo FROM games WHERE rowid = ?';

function top(hits: Uint32Array, count: number, key: Float64Array, want: number): number[] {
  const heap: number[] = [], less = (a: number, b: number) => key[a] < key[b] || (key[a] === key[b] && a > b);
  const down = (i: number) => { for (;;) { let s = i; const l = 2 * i + 1, r = l + 1; if (l < heap.length && less(heap[l], heap[s])) s = l; if (r < heap.length && less(heap[r], heap[s])) s = r; if (s === i) return; [heap[i], heap[s]] = [heap[s], heap[i]]; i = s; } };
  for (let i = 0; i < count; i++) {
    if (heap.length < want) { heap.push(i); if (heap.length === want) for (let k = want >> 1; k >= 0; k--) down(k); } else if (less(heap[0], i)) { heap[0] = i; down(0); }
  }
  return heap.sort((a, b) => (less(a, b) ? 1 : -1)).map((i) => hits[i]);
}

const people = new Map<string, Found>();

const cap = (s: string): string => s.replace(/(^|[\s-])(\p{L})/gu, (_, a: string, l: string) => a + l.toUpperCase());
function known(words: string): Found {
  const w = cap(words.trim()), has = (from: string) => db().prepare("SELECT 1 FROM games WHERE white >= ? AND white < ? LIMIT 1").get(from, `${from}\uffff`) !== undefined;
  return w.length > 1 && has(w) ? { ids: [], games: 1_000, exact: has(`${w},`) } : { ids: [], games: 0, exact: false };
}
function plainSearch(q: MasterQuery, u: Understood): Pick<MasterFound, 'games' | 'total' | 'notReady'> {
  if (u.opening) return { games: [], total: null, notReady: true };
  const [a, b] = u.players.map(cap), side = q.side ? { [q.side]: a, ...(b && { [q.side === 'white' ? 'black' : 'white']: b }) } : b ? { vs: [a, b] as [string, string] } : { player: a };
  const rows = searchGames({ ...(a ? side : {}), eco: u.eco ?? undefined, yearMin: u.years?.[0], yearMax: u.years?.[1], minElo: q.minElo, result: q.result, plyMax: q.maxMoves ? q.maxMoves * 2 : undefined, tag: q.tag, order: q.order, limit: Math.min(q.limit ?? 40, 200), offset: q.offset });
  return { total: null, games: rows.map((g) => ({ id: g.id, white: g.white, black: g.black, result: g.result, event: g.event, site: g.site, date: g.date, year: g.year, eco: g.eco, ply: g.ply, whiteElo: g.white_elo, blackElo: g.black_elo })) };
}
const NOTHING: Understood = { players: [], opening: null, eco: null, years: null, left: [] };
function search(q: MasterQuery): MasterFound {
  const t0 = performance.now(), x = load(), box = (q.q ?? '').trim(), only = /^player:\s*(.+)$/i.exec(box);
  const who = (s: string): Found => { let f = people.get(s); if (!f) { if (people.size > 2_000) people.clear(); people.set(s, (f = x ? findNames(x.names, s) : known(s))); } return f; };
  const { ways, other } = only ? { ways: [{ ...NOTHING, players: [only[1]] }], other: [] } : readBox(box, { player: who, opening: findOpening });

  for (const [i, u] of ways.entries()) {

    const f = u.left.length && !u.players.length && !u.opening && !u.eco && !u.years ? { games: [], total: 0 } : x ? find(x, q, u, who) : plainSearch(q, u);
    if (f.games.length || f.total || i === ways.length - 1) return { ...f, ms: Math.round(performance.now() - t0), understood: u, other };
  }
  return { games: [], total: 0, ms: 0, understood: ways[0], other };
}
function find(x: Index, q: MasterQuery, u: Understood, who: (s: string) => Found): { games: MasterRow[]; total: number } {
  const c = x.cols, { lo, hi, rest } = begins(x, u.opening?.moves ?? []);
  const [a, b] = [0, 1].map((k) => { if (!u.players[k]) return null; const s = new Uint8Array(x.names.rows.length); for (const id of who(u.players[k]).ids) s[id] = 1; return s; });
  let tagged: Uint8Array | null = null;
  if (q.tag) { tagged = new Uint8Array((db().prepare('SELECT MAX(rowid) FROM games').pluck().get() as number) + 1); for (const r of db().prepare('SELECT g.rowid FROM tags t JOIN games g ON g.id = t.game_id WHERE t.tag = ?').pluck().iterate(q.tag) as Iterable<number>) tagged[r] = 1; }
  const eco = ecoNumber(u.eco), result = q.result ? RESULT[q.result] : 0, [since, to] = u.years ?? [0, 0], ply = q.maxMoves ? q.maxMoves * 2 : 0, elo = q.minElo ?? 0;
  const hits = new Uint32Array(hi - lo), key = new Float64Array(hi - lo), order: MasterOrder = q.order ?? 'elo';
  let n = 0;
  for (let i = lo; i < hi; i++) {
    if (c.what[i] & ENGINES || (result && c.what[i] !== result) || (elo && c.elo[i] < elo) || (ply && c.ply[i] > ply) || (eco && c.eco[i] !== eco)) continue;
    if (to && (c.year[i] < since || c.year[i] > to || !c.year[i])) continue;
    if (a) {
      const w = a[c.white[i]] === 1 && q.side !== 'black' && (!b || b[c.black[i]] === 1), l = a[c.black[i]] === 1 && q.side !== 'white' && (!b || b[c.white[i]] === 1);
      if (!w && !l) continue;
    }
    if (tagged && !tagged[c.row[i]]) continue;
    if (rest && !(`${san(x, i)} `).startsWith(`${rest} `)) continue;
    hits[n] = i;
    key[n++] = order === 'newest' ? c.year[i] * 4096 + c.elo[i] : order === 'oldest' ? (c.year[i] ? -c.year[i] * 4096 + c.elo[i] : -1e9) : order === 'longest' ? c.ply[i] : order === 'shortest' ? (c.ply[i] ? -c.ply[i] : -1e9) : c.elo[i] * 4096 + c.year[i];
  }
  const limit = Math.min(Math.max(1, q.limit ?? 40), 200), offset = Math.min(Math.max(0, q.offset ?? 0), 5_000);
  const row = db().prepare(META), games = top(hits, n, key, offset + limit).slice(offset).map((i) => row.get(c.row[i]) as MasterRow);
  return { games, total: n };
}

function next(moves: string[]): MasterNext | null {
  const x = load();
  if (!x || moves.length > 24) return null;
  const { lo, hi } = begins(x, moves), out: MasterNext = { n: 0, moves: [] }, mover = moves.length % 2;
  for (let i = lo; i < hi;) {
    const m = san(x, i).split(' ')[moves.length];
    if (!m) { i++; continue; }
    const end = begins(x, [...moves, m]).hi;
    let n = 0, points = 0;
    for (let k = i; k < end; k++) { const w = x.cols.what[k] & 3; if (x.cols.what[k] & ENGINES || w === 0) continue; n++; points += w === 3 ? 0.5 : (w === 1) === (mover === 0) ? 1 : 0; }
    if (n) { out.moves.push({ san: m, n, score: points / n }); out.n += n; }
    i = Math.max(end, i + 1);
  }
  out.moves.sort((p, q) => q.n - p.n);
  return out;
}

function plan(moves: string[]): MasterPlan | null {
  const x = load();
  if (!x || !moves.length || moves.length > 24) return null;
  const { lo, hi } = begins(x, moves), n = hi - lo, step = Math.max(1, Math.floor(n / 240)), rest: string[][] = [];
  for (let i = lo; i < hi && rest.length < 240; i += step) {
    if (x.cols.what[i] & ENGINES) continue;
    const g = san(x, i).split(' ').slice(moves.length, moves.length + 8);
    if (g.length === 8) rest.push(g);
  }
  return { n, follow: rest.length ? followUps(rest) : [] };
}

const label = (tag: string) => tag.replace(/^(players|openings)_/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2');
function collections(): MasterCollection[] {
  const tags = load()?.tags ?? (db().prepare('SELECT tag, COUNT(*) n FROM tags GROUP BY tag').all() as Array<{ tag: string; n: number }>);
  return tags.map((t) => ({ tag: t.tag, n: t.n, kind: t.tag.startsWith('players_') ? 'player' as const : 'opening' as const, label: label(t.tag) })).sort((a, b) => (a.label < b.label ? -1 : 1));
}
function status(): MasterStatus {
  const m = masters();
  if (!m) return { available: false, games: 0, ready: false };
  const x = load();

  if (x) return { available: true, ready: true, games: x.cols.what.reduce((n, w) => (w & ENGINES ? n : n + 1), 0), from: Number(x.meta.from), to: Number(x.meta.to), collections: x.tags.length };
  const span = m.prepare('SELECT MIN(year) lo, MAX(year) hi FROM games WHERE year IS NOT NULL').get() as { lo: number; hi: number };
  return { available: true, ready: false, games: m.prepare('SELECT COUNT(*) FROM games WHERE engine = 0').pluck().get() as number, from: span.lo, to: span.hi };
}

export type Ask = { what: 'search'; q: MasterQuery } | { what: 'next' | 'plan'; moves: string[] } | { what: 'collections' } | { what: 'status' };
export function answer(a: Ask): unknown {
  if (a.what === 'status') return status();
  if (!masters()) return a.what === 'search' ? { games: [], total: 0, ms: 0, understood: NOTHING, other: [], notReady: true } satisfies MasterFound : a.what === 'collections' ? [] : null;
  return a.what === 'search' ? search(a.q) : a.what === 'next' ? next(a.moves) : a.what === 'plan' ? plan(a.moves) : collections();
}
parentPort?.on('message', ({ id, ask }: { id: number; ask: Ask }) => {
  try { parentPort!.postMessage({ id, ok: answer(ask) }); } catch (e) { parentPort!.postMessage({ id, error: (e as Error).message }); }
});
