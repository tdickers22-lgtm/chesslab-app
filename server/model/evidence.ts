import type Database from 'better-sqlite3';
import { Chess } from 'chess.js';
import { expectedScore, winPct, severityFromWinDrop } from '../../shared/winprob';
import { decodeStored, statCp } from '../../shared/score';
import { summarizeGameClocks, SNAP_MAX_S } from '../analysis/clock';
import detectorConfig from '../../shared/chess/detectors.config.json';
import {
  EVIDENCE_KEYS, OPENINGS, MOTIF_TAGS, VICTIM_TAGS, THINK_BUCKETS, THINK_EDGES, PHASES, ENDGAME_TAGS,
  openingId, openingMatches, type EvidenceKey, type Phase, type TacticalTag,
} from './evidenceKeys';

export const EVIDENCE_VERSION = 2;
export const EVIDENCE_META_KEY = 'evidence_v1';
export const DEFAULT_WINDOW_DAYS = 180;
export const RATING_FLOOR_OFFSET = 150;
export const DEFAULT_B = 1000;
export const THIN_N = 30;
export const THIN_GAMES = 10;
export const Z95 = 1.959963984540054;

export const CONVERT_CP = 300;
export const CONVERT_FROM_PLY = 25;

export const DECIDED_CP = 500;

export const ONLY_MOVE_GAP = 10;

export function isMeasuredTag(tag: string): boolean {
  const base = tag.replace(/^allowed:/, '');
  if ((ENDGAME_TAGS as readonly string[]).includes(base)) return true;
  const enabled = (detectorConfig as { enabled?: Record<string, boolean> }).enabled ?? {};
  return enabled[base] !== false;
}

export const MEASURED_VICTIM_TAGS: readonly TacticalTag[] = VICTIM_TAGS.filter((t) => isMeasuredTag(t));

export interface EvidenceOpts {
  now: number;
  windowDays?: number;
  ratingFloor?: number;
  timeClasses?: string[];
  seed?: number;

  B?: number;
}

export interface ResolvedEvidenceOpts {
  now: number;
  windowDays: number;
  ratingFloor: number;
  currentRapid: number | null;
  timeClasses: string[];
  seed: number;
  B: number;
  fromTs: number;
  toTs: number;
}

export type MetricMethod = 'bootstrap' | 'wilson' | 'katz' | 'count' | 'none';
export type MetricUnit = 'win% points per move' | 'win% points per game' | '%' | 'cp' | 'ratio' | 'count' | 'games' | 'per game';

export interface MetricWindow {
  days: number;
  from: string;
  to: string;
  timeClasses: string[];

  ratingFloor: number;
}

export interface Metric {

  value: number | null;
  lo: number | null;
  hi: number | null;

  n: number;
  nGames: number;
  unit: MetricUnit;
  window: MetricWindow;
  asOf: string;
  method: MetricMethod;
  thin: boolean;
}

export type Evidence = Record<EvidenceKey, Metric>;

export interface EvidenceReport {
  version: number;
  computedTs: number;
  asOf: string;
  opts: ResolvedEvidenceOpts;
  games: { window: number; analysed: number; withMoves: number; withClocks: number; unparsable: number };
  metrics: Evidence;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function resampleWeights(G: number, B: number, seed: number): Uint16Array {
  const W = new Uint16Array(B * G);
  if (G === 0) return W;
  const rand = mulberry32(seed);
  for (let b = 0; b < B; b++) {
    const base = b * G;
    for (let i = 0; i < G; i++) W[base + Math.floor(rand() * G)]++;
  }
  return W;
}

export function quantileSorted(v: ArrayLike<number>, q: number): number {
  const m = v.length;
  if (m === 0) return NaN;
  const h = (m - 1) * q;
  const lo = Math.floor(h);
  const hi = Math.min(m - 1, lo + 1);
  return v[lo] + (h - lo) * (v[hi] - v[lo]);
}

export function bootstrapRatio(
  num: ArrayLike<number>, den: ArrayLike<number>, W: Uint16Array, B: number, G: number, level = 0.95,
): [number, number] | null {
  const idx: number[] = [];
  for (let g = 0; g < G; g++) if (den[g] !== 0 || num[g] !== 0) idx.push(g);
  if (!idx.length) return null;
  const stats = new Float64Array(B);
  let k = 0;
  for (let b = 0; b < B; b++) {
    const base = b * G;
    let sn = 0, sd = 0;
    for (const g of idx) {
      const w = W[base + g];
      if (w) { sn += w * num[g]; sd += w * den[g]; }
    }
    if (sd !== 0) stats[k++] = sn / sd;
  }
  if (k < B / 2) return null;
  const s = stats.subarray(0, k).sort();
  const a = (1 - level) / 2;
  return [quantileSorted(s, a), quantileSorted(s, 1 - a)];
}

export function wilson(x: number, n: number, z: number = Z95): [number, number] | null {
  if (n <= 0) return null;
  const p = x / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

export function katzRR(a: number, n1: number, c: number, n0: number, z: number = Z95):
  { rr: number; lo: number; hi: number; corrected: boolean } | null {
  if (n1 <= 0 || n0 <= 0) return null;
  let A = a, N1 = n1, C = c, N0 = n0;
  const corrected = a === 0 || c === 0 || a === n1 || c === n0;
  if (corrected) { A += 0.5; C += 0.5; N1 += 1; N0 += 1; }
  const rr = (A / N1) / (C / N0);
  const se = Math.sqrt(1 / A - 1 / N1 + 1 / C - 1 / N0);
  return { rr, lo: rr * Math.exp(-z * se), hi: rr * Math.exp(z * se), corrected };
}

export interface GameReplay {
  pgnLength: number;

  phase: Uint8Array;
  uci: string[];

  think: Float64Array;

  tt: Uint8Array;

  capture: Uint8Array;
  hasClocks: boolean;
}
export type ReplayCache = Map<string, GameReplay | null>;

const PHASE_OF_CODE: readonly Phase[] = ['opening', 'middlegame', 'endgame'];

export function phaseCode(minorMajor: number, ply: number): 0 | 1 | 2 {
  if (minorMajor <= 6) return 2;
  if (ply <= 20 && minorMajor >= 10) return 0;
  return 1;
}

function minorMajor(fen: string): number {
  let n = 0;
  const board = fen.split(' ')[0];
  for (let i = 0; i < board.length; i++) {
    const ch = board[i];
    if (ch === 'n' || ch === 'b' || ch === 'r' || ch === 'q' || ch === 'N' || ch === 'B' || ch === 'R' || ch === 'Q') n++;
  }
  return n;
}

export function replayGame(pgn: string, color: string, timeControl: string | null): GameReplay | null {
  let hist: Array<{ from: string; to: string; promotion?: string; captured?: string; before: string }>;
  try {
    const c = new Chess();
    c.loadPgn(pgn);
    hist = c.history({ verbose: true });
  } catch {
    return null;
  }
  const L = hist.length;
  const phase = new Uint8Array(L);
  const capture = new Uint8Array(L);
  const uci: string[] = new Array(L);
  let mm = L ? minorMajor(hist[0].before) : 14;
  for (let i = 0; i < L; i++) {
    const m = hist[i];
    phase[i] = phaseCode(mm, i + 1);
    uci[i] = m.from + m.to + (m.promotion ?? '');
    if (m.captured) capture[i] = 1;
    if (m.captured && m.captured !== 'p') mm--;
    if (m.promotion) mm++;
  }
  const think = new Float64Array(L).fill(NaN);
  const tt = new Uint8Array(L);
  let hasClocks = false;
  if (timeControl && (color === 'white' || color === 'black')) {
    const s = summarizeGameClocks(pgn, color, timeControl);
    if (s?.hasClocks) {
      hasClocks = true;
      for (const mv of s.moves) {
        if (mv.think === null || mv.ply < 1 || mv.ply > L) continue;
        think[mv.ply - 1] = mv.think;
        if (mv.tt) tt[mv.ply - 1] = 1;
      }
    }
  }
  return { pgnLength: pgn.length, phase, uci, think, tt, capture, hasClocks };
}

interface GameRow {
  id: string; end_time: number; color: string; result: string | null; result_detail: string | null; user_rating: number | null;
  time_control: string | null; opening_name: string | null; eco: string | null; accuracy: number | null;
  analyzed: number; pgn: string | null;
}

class PerGame {
  num: Float64Array; den: Float64Array; cnt: Float64Array;
  constructor(G: number) { this.num = new Float64Array(G); this.den = new Float64Array(G); this.cnt = new Float64Array(G); }
}

function onlyRated(db: Database.Database): string {
  return (db.prepare("SELECT 1 FROM pragma_table_info('games') WHERE name = 'kind'").get()) ? "kind = 'rated'" : '1';
}

export function resolveEvidenceOpts(db: Database.Database, opts: EvidenceOpts): ResolvedEvidenceOpts {
  const now = opts.now;
  const windowDays = opts.windowDays ?? DEFAULT_WINDOW_DAYS;
  const toTs = Math.floor(now / 1000);
  const fromTs = Math.floor((now - windowDays * 86_400_000) / 1000);
  const row = db.prepare(
    `SELECT user_rating r FROM games WHERE ${onlyRated(db)} AND time_class = 'rapid' AND user_rating IS NOT NULL AND end_time <= ?
      ORDER BY end_time DESC LIMIT 1`,
  ).get(toTs) as { r: number } | undefined;
  const currentRapid = row?.r ?? null;
  return {
    now, windowDays,
    ratingFloor: opts.ratingFloor ?? (currentRapid ?? 1500) - RATING_FLOOR_OFFSET,
    currentRapid,
    timeClasses: opts.timeClasses?.length ? [...opts.timeClasses] : ['rapid'],
    seed: opts.seed ?? 1,
    B: opts.B ?? DEFAULT_B,
    fromTs, toTs,
  };
}

function isoDay(sec: number): string { return new Date(sec * 1000).toISOString().slice(0, 10); }

function* evidenceSteps(db: Database.Database, opts: EvidenceOpts, cache: ReplayCache, batch: number): Generator<void, EvidenceReport> {
  const o = resolveEvidenceOpts(db, opts);
  const tcPh = o.timeClasses.map(() => '?').join(',');

  const scope = `SELECT id FROM (
      SELECT id, time_class, end_time, color,
             COALESCE(LAG(user_rating) OVER (PARTITION BY time_class ORDER BY end_time, id), user_rating) AS pre
        FROM games WHERE ${onlyRated(db)} AND user_rating IS NOT NULL)
    WHERE time_class IN (${tcPh}) AND end_time >= ? AND end_time <= ? AND pre >= ? AND color IN ('white','black')`;
  const where = `id IN (${scope})`;
  const params = [...o.timeClasses, o.fromTs, o.toTs, o.ratingFloor];

  const games = db.prepare(
    `SELECT id, end_time, color, result, result_detail, user_rating, time_control, opening_name, eco, accuracy, analyzed, pgn
       FROM games WHERE ${where} ORDER BY end_time, id -- rated games: scope above`,
  ).all(...params) as GameRow[];
  const G = games.length;
  const gi = new Map<string, number>();
  games.forEach((g, i) => gi.set(g.id, i));

  const evalCp: Array<Map<number, number>> = games.map(() => new Map());
  const evalBest: Array<Map<number, string>> = games.map(() => new Map());
  const evalAlt: Array<Map<number, number>> = games.map(() => new Map());

  const hasRough = (db.prepare("SELECT name FROM pragma_table_info('evals')").all() as Array<{ name: string }>).some((c) => c.name === 'eval2_rough');
  const evalRows = db.prepare(
    `SELECT game_id, ply, cp, best_move, ${hasRough ? 'COALESCE(eval2, eval2_rough)' : 'eval2'} AS eval2 FROM evals
      WHERE game_id IN (SELECT id FROM games WHERE ${where} AND analyzed = 1) AND cp IS NOT NULL -- rated games: scope above`,
  ).iterate(...params) as Iterable<{ game_id: string; ply: number; cp: number; best_move: string | null; eval2: number | null }>;
  for (const r of evalRows) {
    const i = gi.get(r.game_id);
    if (i === undefined) continue;
    evalCp[i].set(r.ply, r.cp);
    if (r.best_move) evalBest[i].set(r.ply, r.best_move);
    if (r.eval2 !== null && r.eval2 !== undefined) evalAlt[i].set(r.ply, r.eval2);
  }

  const hasRefute = (db.prepare("SELECT name FROM pragma_table_info('mistakes')").all() as Array<{ name: string }>).some((c) => c.name === 'refute_line');

  const mistakes = db.prepare(
    `SELECT game_id, ply, motifs, eval_before, eval_after, ${hasRefute ? 'refute_line' : 'NULL AS refute_line'} FROM mistakes
      WHERE severity IS NOT 'none' AND game_id IN (SELECT id FROM games WHERE ${where} AND analyzed = 1) -- rated games: scope above`,
  ).all(...params) as Array<{ game_id: string; ply: number; motifs: string | null; eval_before: number | null; eval_after: number | null; refute_line: string | null }>;

  let misses = 0;
  let unparsable = 0;
  const replays: Array<GameReplay | null> = new Array(G).fill(null);
  for (let i = 0; i < G; i++) {
    const g = games[i];
    if (!g.analyzed || !g.pgn || evalCp[i].size === 0) continue;
    let r = cache.get(g.id);
    if (r === undefined || (r && r.pgnLength !== g.pgn.length)) {
      r = replayGame(g.pgn, g.color, g.time_control);
      cache.set(g.id, r);
      if (++misses % batch === 0) yield;
    }
    if (!r) unparsable++;
    replays[i] = r;
  }

  const acc = new Map<string, PerGame>();
  const A = (k: string): PerGame => { let a = acc.get(k); if (!a) { a = new PerGame(G); acc.set(k, a); } return a; };
  const props = new Map<string, { x: number; n: number; games: Set<number> }>();
  const P = (k: string) => { let p = props.get(k); if (!p) { p = { x: 0, n: 0, games: new Set() }; props.set(k, p); } return p; };
  const counts = new Map<string, { n: number; games: Set<number> }>();
  const C = (k: string) => { let c = counts.get(k); if (!c) { c = { n: 0, games: new Set() }; counts.set(k, c); } return c; };
  const snap = { a: 0, n1: 0, c: 0, n0: 0, games: new Set<number>() };
  const calm = { a: 0, n1: 0, c: 0, n0: 0, games: new Set<number>() };

  let analysed = 0, withMoves = 0, withClocks = 0;
  for (let i = 0; i < G; i++) {
    const g = games[i];
    const won = g.result === 'win' ? 1 : g.result === 'draw' ? 0.5 : g.result === 'loss' ? 0 : null;

    for (const op of OPENINGS) {
      if (!openingMatches(op, g.color, g.opening_name, g.eco)) continue;
      const id = openingId(op);
      const c = C(`opening.${id}.n`); c.n++; c.games.add(i);
      if (won !== null) { const s = P(`opening.${id}.score`); s.x += won; s.n += 1; s.games.add(i); }
      if (g.analyzed && g.accuracy !== null) { const a = A(`accuracy.opening.${id}`); a.num[i] += g.accuracy; a.den[i] += 1; a.cnt[i] += 1; }
    }
    if (!g.analyzed || evalCp[i].size === 0) continue;
    analysed++;
    if (g.accuracy !== null) { const a = A('accuracy.overall'); a.num[i] += g.accuracy; a.den[i] += 1; a.cnt[i] += 1; }

    for (const t of MOTIF_TAGS) { const a = A(`motif.esPerGame.${t}`); a.den[i] = 1; a.cnt[i] = 1; }
    for (const k of ['tactics.allowedPerGame', 'tactics.missedPerGame']) { const a = A(k); a.den[i] = 1; a.cnt[i] = 1; }

    const sign = g.color === 'white' ? 1 : -1;
    const cps = evalCp[i];

    let reached = false;
    let held = false;
    for (const [ply, cp] of cps) {
      if (ply < CONVERT_FROM_PLY || statCp(decodeStored(sign * cp)) < CONVERT_CP) continue;
      reached = true;
      if ((ply % 2 === 0) === (g.color === 'white')) { held = true; break; }
    }
    if (reached && won !== null) { const p = P('convert.plus3'); p.n++; if (g.result === 'loss') p.x++; p.games.add(i); }
    if (held && won !== null) {
      for (const k of ['plus3.won', 'plus3.drawn', 'plus3.lost', 'plus3.lostOnTime']) { const p = P(k); p.n++; p.games.add(i); }
      if (g.result === 'win') P('plus3.won').x++;
      else if (g.result === 'draw') P('plus3.drawn').x++;
      else {
        P('plus3.lost').x++;
        if (g.result_detail === 'timeout') P('plus3.lostOnTime').x++;
      }
    }

    const rp = replays[i];
    if (!rp) continue;
    let moves = 0;
    const first = g.color === 'white' ? 1 : 2;
    for (let ply = first; ply <= rp.uci.length; ply += 2) {
      const cb = cps.get(ply);
      const ca = cps.get(ply + 1);
      if (cb === undefined || ca === undefined) continue;
      const b = sign * cb;
      const a = sign * ca;
      const isBest = evalBest[i].get(ply) === rp.uci[ply - 1];
      const es = isBest ? 0 : Math.max(0, expectedScore(b) - expectedScore(a));
      const cpl = isBest ? 0 : Math.max(0, statCp(decodeStored(b)) - statCp(decodeStored(a)));
      const blunder = !isBest && severityFromWinDrop(winPct(b) - winPct(a)) === 'blunder';
      const ph = PHASE_OF_CODE[rp.phase[ply - 1]];
      const open = Math.abs(statCp(decodeStored(b))) < DECIDED_CP;
      moves++;
      for (const key of [`loss.per100.${ph}`, 'loss.per100.all']) { const x = A(key); x.num[i] += es; x.den[i] += 1; x.cnt[i] += 1; }
      if (open) for (const key of [`loss.undecided.${ph}`, 'loss.undecided.all']) { const x = A(key); x.num[i] += es; x.den[i] += 1; x.cnt[i] += 1; }
      for (const key of [`acpl.${ph}`, 'acpl.all']) { const x = A(key); x.num[i] += cpl; x.den[i] += 1; x.cnt[i] += 1; }
      for (const p2 of PHASES) {
        const x = A(`loss.share.${p2}`);
        x.den[i] += es;
        if (p2 === ph) { x.num[i] += es; x.cnt[i] += 1; }
      }
      const t = rp.think[ply - 1];
      if (!Number.isNaN(t)) {
        const isSnap = t < SNAP_MAX_S;
        let bi = 0;
        while (bi < THINK_BUCKETS.length - 1 && t >= THINK_EDGES[bi + 1]) bi++;
        const tb = P(`snap.table.${THINK_BUCKETS[bi]}`); tb.n++; if (blunder) tb.x++; tb.games.add(i);
        const sm = P('snap.shareMoves'); sm.n++; if (isSnap) sm.x++; sm.games.add(i);
        if (blunder) { const sb = P('snap.shareBlunders'); sb.n++; if (isSnap) sb.x++; sb.games.add(i); }
        if (isSnap) { snap.n1++; if (blunder) snap.a++; } else { snap.n0++; if (blunder) snap.c++; }
        snap.games.add(i);

        const inTt = rp.tt[ply - 1] === 1;
        const ts = P('trouble.share'); ts.n++; if (inTt) ts.x++; ts.games.add(i);
        const tb2 = P(inTt ? 'trouble.blunders.in' : 'trouble.blunders.out'); tb2.n++; if (blunder) tb2.x++; tb2.games.add(i);
        if (isSnap) { const t3 = P(inTt ? 'trouble.snap.in' : 'trouble.snap.out'); t3.n++; if (blunder) t3.x++; t3.games.add(i); }

        const e2 = evalAlt[i].get(ply);
        const onlyMove = e2 === undefined ? null : winPct(b) - winPct(sign * e2) >= ONLY_MOVE_GAP;
        const recapture = ply >= 2 && rp.capture[ply - 1] === 1 && rp.capture[ply - 2] === 1
          && rp.uci[ply - 1].slice(2, 4) === rp.uci[ply - 2].slice(2, 4);
        if (!inTt && open && ph !== 'opening' && !recapture && onlyMove === false) {
          const c3 = P(isSnap ? 'snap.calm.fast' : 'snap.calm.slow'); c3.n++; if (blunder) c3.x++; c3.games.add(i);
          if (isSnap) { calm.n1++; if (blunder) calm.a++; } else { calm.n0++; if (blunder) calm.c++; }
          calm.games.add(i);
        }
      }
    }
    if (moves) withMoves++;
    if (rp.hasClocks) withClocks++;
  }

  for (const m of mistakes) {
    const i = gi.get(m.game_id);
    if (i === undefined || evalCp[i].size === 0) continue;
    let tags: string[];
    try { tags = JSON.parse(m.motifs || '[]'); } catch { continue; }
    if (!Array.isArray(tags) || !tags.length) continue;
    const es = m.eval_before !== null && m.eval_after !== null
      ? Math.max(0, expectedScore(m.eval_before) - expectedScore(m.eval_after)) : 0;
    const set = new Set(tags);
    for (const t of set) {
      if (!(MOTIF_TAGS as readonly string[]).includes(t)) continue;
      const c = C(`motif.n.${t}`); c.n++; c.games.add(i);
      A(`motif.esPerGame.${t}`).num[i] += es;
    }
    const v = A('victim.ratio');
    let allowedAny = false, missedAny = false;
    for (const t of MEASURED_VICTIM_TAGS) {
      if (set.has(`allowed:${t}`)) { v.num[i] += 1; v.cnt[i] += 1; allowedAny = true; }
      if (set.has(t)) { v.den[i] += 1; v.cnt[i] += 1; missedAny = true; }
    }
    if (allowedAny) A('tactics.allowedPerGame').num[i] += 1;
    if (missedAny) A('tactics.missedPerGame').num[i] += 1;

    const reply = replays[i]?.uci[m.ply];
    if (allowedAny && reply !== undefined) {
      let ref: unknown = null;
      try { ref = JSON.parse(m.refute_line || 'null'); } catch { ref = null; }
      if (Array.isArray(ref) && typeof ref[0] === 'string') {
        const pn = A('tactics.punished');
        pn.den[i] += 1; pn.cnt[i] += 1;
        if (ref[0] === reply) pn.num[i] += 1;
      }
    }
  }

  const window: MetricWindow = { days: o.windowDays, from: isoDay(o.fromTs), to: isoDay(o.toTs), timeClasses: o.timeClasses, ratingFloor: o.ratingFloor };
  const asOf = new Date(o.now).toISOString();
  const W = resampleWeights(G, o.B, o.seed);
  const thinOf = (n: number, nGames: number) => n < THIN_N || nGames < THIN_GAMES;
  const empty = (unit: MetricUnit, method: MetricMethod): Metric => ({ value: null, lo: null, hi: null, n: 0, nGames: 0, unit, window, asOf, method, thin: true });

  const fromBootstrap = (key: string, unit: MetricUnit, scale: number): Metric => {
    const a = acc.get(key);
    if (!a) return empty(unit, 'bootstrap');
    let sn = 0, sd = 0, n = 0, nGames = 0;
    for (let i = 0; i < G; i++) { sn += a.num[i]; sd += a.den[i]; n += a.cnt[i]; if (a.cnt[i] > 0) nGames++; }
    if (sd === 0 || n === 0) return { ...empty(unit, 'bootstrap'), n, nGames };
    const ci = bootstrapRatio(a.num, a.den, W, o.B, G);
    return {
      value: (sn / sd) * scale, lo: ci ? ci[0] * scale : null, hi: ci ? ci[1] * scale : null,
      n, nGames, unit, window, asOf, method: ci ? 'bootstrap' : 'none', thin: thinOf(n, nGames),
    };
  };
  const fromWilson = (key: string): Metric => {
    const p = props.get(key);
    if (!p || p.n === 0) return empty('%', 'wilson');
    const ci = wilson(p.x, p.n)!;
    return { value: (p.x / p.n) * 100, lo: ci[0] * 100, hi: ci[1] * 100, n: p.n, nGames: p.games.size, unit: '%', window, asOf, method: 'wilson', thin: thinOf(p.n, p.games.size) };
  };
  const fromCount = (key: string, unit: MetricUnit): Metric => {
    const c = counts.get(key);
    const n = c?.n ?? 0;
    const nGames = c?.games.size ?? 0;

    return { value: n, lo: n, hi: n, n, nGames, unit, window, asOf, method: 'count', thin: thinOf(n, nGames) };
  };

  const metrics = {} as Evidence;
  for (const key of EVIDENCE_KEYS) {
    let m: Metric;
    if (key.startsWith('loss.per100.')) m = fromBootstrap(key, 'win% points per move', 100);
    else if (key.startsWith('loss.share.')) m = fromBootstrap(key, '%', 100);
    else if (key.startsWith('acpl.')) m = fromBootstrap(key, 'cp', 1);
    else if (key.startsWith('loss.undecided.')) m = fromBootstrap(key, 'win% points per move', 100);
    else if (key === 'snap.rr' || key === 'snap.calm.rr') {
      const t = key === 'snap.rr' ? snap : calm;
      const k = katzRR(t.a, t.n1, t.c, t.n0);
      const n = t.n1 + t.n0;
      m = k
        ? { value: k.rr, lo: k.lo, hi: k.hi, n, nGames: t.games.size, unit: 'ratio', window, asOf, method: 'katz', thin: thinOf(n, t.games.size) }
        : { ...empty('ratio', 'katz'), n, nGames: t.games.size };
    } else if (key.startsWith('snap.') || key.startsWith('trouble.')) m = fromWilson(key);
    else if (key.startsWith('accuracy.')) m = fromBootstrap(key, '%', 1);
    else if (key === 'victim.ratio') m = fromBootstrap(key, 'ratio', 1);
    else if (key === 'tactics.punished') m = fromBootstrap(key, '%', 100);
    else if (key.startsWith('tactics.')) m = fromBootstrap(key, 'per game', 1);
    else if (key === 'convert.plus3' || key.startsWith('plus3.')) m = fromWilson(key);
    else if (key.startsWith('motif.') && !isMeasuredTag(key.replace(/^motif\.(?:n|esPerGame)\./, ''))) {

      m = { ...empty(key.startsWith('motif.n.') ? 'count' : 'win% points per game', 'none') };
    } else if (key.startsWith('motif.n.')) m = fromCount(key, 'count');
    else if (key.startsWith('motif.esPerGame.')) m = fromBootstrap(key, 'win% points per game', 100);
    else if (key.endsWith('.n')) m = fromCount(key, 'games');
    else m = fromWilson(key);
    metrics[key] = m;
  }

  return {
    version: EVIDENCE_VERSION,
    computedTs: Date.now(),
    asOf,
    opts: o,
    games: { window: G, analysed, withMoves, withClocks, unparsable },
    metrics,
  };
}

export function computeEvidence(db: Database.Database, opts: EvidenceOpts, cache: ReplayCache = new Map()): EvidenceReport {
  const it = evidenceSteps(db, opts, cache, Number.MAX_SAFE_INTEGER);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

export async function computeEvidenceAsync(
  db: Database.Database, opts: EvidenceOpts, cache: ReplayCache = new Map(), batch = 10,
): Promise<EvidenceReport> {
  const it = evidenceSteps(db, opts, cache, Math.max(1, batch));
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    await new Promise<void>((res) => setImmediate(res));
  }
}

export function checkEvidence(report: EvidenceReport): string[] {
  const out: string[] = [];
  for (const key of EVIDENCE_KEYS) {
    const m = report.metrics[key];
    if (!m) { out.push(`${key}: missing`); continue; }
    if (!Number.isFinite(m.n) || m.n < 0) out.push(`${key}: no n`);
    if (!m.window || !m.asOf) out.push(`${key}: no window or asOf`);
    if (m.value === null) {
      if (!m.thin) out.push(`${key}: no value but not marked thin`);
      continue;
    }
    if (!Number.isFinite(m.value)) out.push(`${key}: value ${m.value}`);
    if (m.lo === null || m.hi === null || !Number.isFinite(m.lo) || !Number.isFinite(m.hi)) { out.push(`${key}: no interval (method ${m.method})`); continue; }
    const eps = 1e-9 * Math.max(1, Math.abs(m.value));
    if (m.lo > m.value + eps || m.hi < m.value - eps) out.push(`${key}: interval [${m.lo}, ${m.hi}] does not contain ${m.value}`);

    if (m.n === 0 && m.method !== 'count') out.push(`${key}: value without n`);
    if (m.method === 'count' && m.n !== m.value) out.push(`${key}: count ${m.value} but n ${m.n}`);
  }
  return out;
}
