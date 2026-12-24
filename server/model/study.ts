import type { Statement } from 'better-sqlite3';
import { db, getMeta, setMeta } from '../db/index';
import {
  STUDY_MODES, STUDY_TZ, MODE_GROUP, isStudyMode, INGEST_MAX_ITEMS, MAX_SEGMENT_MS, MAX_SEGMENT_AGE_MS,
  FUTURE_SKEW_MS, STUDY_RANGES,
  type StudyItemOut, type StudyMode, type StudyDevice, type StudyRange, type StudySummary, type StudyToday,
  type StudySessionRow, type StudySplit,
} from '../../shared/study';
import {
  tzParts, localHHMM, localMidnightMs, addLocalDays, splitAtHours, unionAttribute, unionIntervals,
  subtractIntervals, covers, mergeSessions, clusterEvidence, daysActive,
  type Evidence, type EvidenceCluster, type Interval, type Piece, type Seg,
} from './studymath';

export const BACKFILL_FLAG = 'study_backfill_v1';
export const BACKFILL_METHOD = 'evidence-v1';
const COVER_PAD_MS = 2 * 60_000;

const stmts = new Map<string, Statement>();
function q(sql: string): Statement {
  let s = stmts.get(sql);
  if (!s) { s = db.prepare(sql); stmts.set(sql, s); }
  return s;
}

const knownTables = new Set<string>();

export function tableExists(name: string): boolean {
  if (knownTables.has(name)) return true;
  const ok = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
  if (ok) knownTables.add(name);
  return ok;
}

export function trackingSince(): number | null {
  const v = Number(getMeta('study_tracking_since'));
  return Number.isFinite(v) && v > 0 ? v : null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

let memo: { key: string; base: Base } | null = null;

export function resetStudyMemo(): void { memo = null; }

const LIVE_DEVICES: ReadonlySet<string> = new Set(['mac', 'phone-full', 'web']);
const CLIENT_ID_RE = /^[A-Za-z0-9._:-]{1,80}$/;

export interface IngestCtx { origin: 'live' | 'pocket'; device: unknown; sim?: unknown; now: number }

export function ingestSegments(items: unknown[], ctx: IngestCtx): StudyItemOut[] {
  const now = Math.round(ctx.now);
  const list = Array.isArray(items) ? items : [];
  const device: StudyDevice = ctx.origin === 'pocket'
    ? 'phone-pocket'
    : (typeof ctx.device === 'string' && LIVE_DEVICES.has(ctx.device) ? ctx.device as StudyDevice : 'web');
  const simulator = ctx.sim === true || (ctx.origin === 'pocket' && typeof ctx.device === 'string' && /simulator/i.test(ctx.device));

  let changed = false;
  const out: StudyItemOut[] = [];
  const run = db.transaction(() => {
    list.forEach((raw, i) => {
      const it = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const clientId = typeof it.clientId === 'string' ? it.clientId.trim() : '';
      if (i >= INGEST_MAX_ITEMS) { out.push({ clientId, status: 'error', error: 'batch limit' }); return; }
      if (!CLIENT_ID_RE.test(clientId)) { out.push({ clientId, status: 'rejected', error: 'clientId required' }); return; }
      if (simulator) { out.push({ clientId, status: 'rejected', error: 'simulator time is not study time' }); return; }
      try {
        const s0 = Number(it.start), e0 = Number(it.end);
        if (!Number.isFinite(s0) || !Number.isFinite(e0) || Math.round(e0) < Math.round(s0) || s0 <= 0) {
          out.push({ clientId, status: 'rejected', error: 'bad times' }); return;
        }
        const start = Math.round(s0);
        let end = Math.round(e0);
        let flags = 0;
        if (start > now + FUTURE_SKEW_MS) { out.push({ clientId, status: 'rejected', error: 'in the future' }); return; }
        if (start < now - MAX_SEGMENT_AGE_MS) { out.push({ clientId, status: 'rejected', error: 'too old' }); return; }
        if (end > now + FUTURE_SKEW_MS) { end = Math.max(start, now); flags |= 2; }
        if (end - start > MAX_SEGMENT_MS) { end = start + MAX_SEGMENT_MS; flags |= 1; }
        const mode: StudyMode = isStudyMode(it.mode) ? it.mode : 'other';
        const route = typeof it.route === 'string' ? it.route.trim().slice(0, 200) || null : null;

        const prior = q('SELECT start_ts, end_ts, flags FROM study_segments WHERE client_id = ?').get(clientId) as
          { start_ts: number; end_ts: number; flags: number } | undefined;
        if (!prior) {
          q(`INSERT INTO study_segments (client_id, device, mode, route, origin, start_ts, end_ts, flags, received_ts, updated_ts)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(clientId, device, mode, route, ctx.origin, start, end, flags, now, now);
          changed = true;
          out.push({ clientId, status: 'ok', start, end });
          return;
        }
        const ns = Math.min(prior.start_ts, start), ne = Math.max(prior.end_ts, end), nf = prior.flags | flags;
        if (ns === prior.start_ts && ne === prior.end_ts) {
          if (nf !== prior.flags) q('UPDATE study_segments SET flags = ? WHERE client_id = ?').run(nf, clientId);
          out.push({ clientId, status: 'duplicate', start: ns, end: ne });
          return;
        }
        q('UPDATE study_segments SET start_ts = ?, end_ts = ?, flags = ?, updated_ts = ? WHERE client_id = ?').run(ns, ne, nf, now, clientId);
        changed = true;
        out.push({ clientId, status: 'ok', start: ns, end: ne });
      } catch (e) {
        out.push({ clientId, status: 'error', error: (e as Error).message });
      }
    });
  });
  run();
  if (changed) resetStudyMemo();
  return out;
}

const SEC = 1000, MIN = 60 * SEC;

export const evidenceSpan = (timeMs: unknown, dflt: number): number => {
  const v = Number(timeMs);
  return clamp(Number.isFinite(v) && v > 0 ? v : dflt, 5 * SEC, 10 * MIN);
};

const ANSWER_MODE: Record<string, StudyMode> = { two: 'safecheck', tactic: 'tactic', defend: 'defend', blind: 'blind', guess: 'guess' };
const ATTEMPT_MODE: Record<string, StudyMode> = { standard: 'puzzles', blind: 'blind', rush: 'rush', calc: 'deepcalc', chances: 'chances', defend: 'defend', tactic: 'tactic', repeat: 'woodpecker' };

export function evidenceRows(from: number, to: number, opts: { srs: boolean }): Evidence[] {
  const out: Evidence[] = [];
  const push = (at: number, start: number, end: number, mode: StudyMode, source: string, device?: string) => {
    if (Number.isFinite(at) && at >= from && at < to && end >= start) out.push({ at, start, end, mode, source, device });
  };
  const range = [from, to];

  for (const r of q('SELECT ts, time_ms, track FROM attempts WHERE ts >= ? AND ts < ?').all(...range) as { ts: number; time_ms: number | null; track: string }[]) {
    push(r.ts, r.ts - evidenceSpan(r.time_ms, MIN), r.ts, ATTEMPT_MODE[r.track] ?? 'puzzles', 'attempts');
  }
  if (tableExists('rush_runs')) {
    for (const r of q('SELECT ts, started_ts, duration_ms FROM rush_runs WHERE ts >= ? AND ts < ?').all(...range) as { ts: number; started_ts: number | null; duration_ms: number }[]) {
      const start = r.started_ts && r.started_ts <= r.ts ? Math.max(r.started_ts, r.ts - 30 * MIN) : r.ts - clamp(Number(r.duration_ms) || 0, 0, 15 * MIN);
      push(r.ts, start, r.ts, 'rush', 'rush');
    }
  }
  for (const r of q('SELECT ts, moves FROM coach_games WHERE ts >= ? AND ts < ?').all(...range) as { ts: number; moves: string | null }[]) {
    const plies = (r.moves ?? '').trim().split(/\s+/).filter(Boolean).length;
    push(r.ts, r.ts, r.ts + (plies ? clamp(plies * 8 * SEC, MIN, 30 * MIN) : MIN), 'coach', 'coach');
  }
  if (opts.srs) {
    for (const r of q('SELECT last_review FROM srs_cards WHERE last_review >= ? AND last_review < ?').all(...range) as { last_review: number }[]) {
      push(r.last_review, r.last_review - 30 * SEC, r.last_review, 'drill', 'srs');
    }
  }
  if (tableExists('pocket_reviews')) {
    for (const r of q('SELECT ts, time_ms FROM pocket_reviews WHERE ts >= ? AND ts < ?').all(...range) as { ts: number; time_ms: number | null }[]) {
      push(r.ts, r.ts - evidenceSpan(r.time_ms, 30 * SEC), r.ts, 'drill', 'pocket', 'phone-pocket');
    }
  }
  const timed: Array<[string, StudyMode]> = [['deepcalc_attempts', 'deepcalc'], ['safecheck_attempts', 'safecheck'], ['woodpecker_attempts', 'woodpecker']];
  for (const [table, mode] of timed) {
    if (!tableExists(table)) continue;
    for (const r of q(`SELECT ts, time_ms FROM ${table} WHERE ts >= ? AND ts < ?`).all(...range) as { ts: number; time_ms: number | null }[]) {
      push(r.ts, r.ts - evidenceSpan(r.time_ms, MIN), r.ts, mode, mode);
    }
  }
  if (tableExists('mode_answers')) {
    for (const r of q('SELECT ts, time_ms, mode FROM mode_answers WHERE ts >= ? AND ts < ?').all(...range) as { ts: number; time_ms: number | null; mode: string }[]) {
      push(r.ts, r.ts - evidenceSpan(r.time_ms, MIN), r.ts, ANSWER_MODE[r.mode] ?? 'puzzles', 'modes');
    }
  }
  if (tableExists('tb_attempts')) {
    for (const r of q('SELECT ts FROM tb_attempts WHERE ts >= ? AND ts < ?').all(...range) as { ts: number }[]) {
      push(r.ts, r.ts - 30 * SEC, r.ts, 'endgames', 'endgames');
    }
  }
  if (tableExists('course_exam_runs')) {
    for (const r of q('SELECT started_ts, finished_ts FROM course_exam_runs WHERE started_ts >= ? AND started_ts < ?').all(...range) as { started_ts: number; finished_ts: number | null }[]) {
      const end = r.finished_ts && r.finished_ts >= r.started_ts ? Math.min(r.finished_ts, r.started_ts + 60 * MIN) : r.started_ts + MIN;
      push(r.started_ts, r.started_ts, end, 'courses', 'exam');
    }
  }
  if (tableExists('course_exam_answers')) {
    for (const r of q('SELECT ts FROM course_exam_answers WHERE ts >= ? AND ts < ?').all(...range) as { ts: number }[]) {
      push(r.ts, r.ts - 30 * SEC, r.ts, 'courses', 'exam');
    }
  }
  try {
    const log = JSON.parse(getMeta('course_study_log') ?? '[]') as Array<{ ts?: unknown }>;
    if (Array.isArray(log)) {
      for (const e of log) {
        const ts = Number(e?.ts);
        if (Number.isFinite(ts)) push(ts, ts - 5 * MIN, ts, 'courses', 'lessons');
      }
    }
  } catch {  }
  for (const r of q('SELECT created FROM explanations WHERE created >= ? AND created < ?').all(...range) as { created: number }[]) {
    push(r.created, r.created - MIN, r.created, 'games', 'explanations');
  }
  return out;
}

export interface BackfillResult { computed: boolean; sessions: number; ms: number }

export function ensureStudyBackfill(now = Date.now()): BackfillResult {
  if (!tableExists('study_estimates')) return { computed: false, sessions: 0, ms: 0 };
  const flag = getMeta(BACKFILL_FLAG);
  if (flag) {
    try { const f = JSON.parse(flag); return { computed: false, sessions: Number(f.sessions) || 0, ms: Number(f.ms) || 0 }; }
    catch { return { computed: false, sessions: 0, ms: 0 }; }
  }
  const since = trackingSince() ?? now;
  const ev = evidenceRows(0, since, { srs: true }).filter((e) => e.end <= since);
  const clusters = clusterEvidence(ev);
  let ms = 0;
  db.transaction(() => {
    const ins = q(`INSERT INTO study_estimates (start_ts, end_ts, ms, modes_json, evidence_json, device, method, computed_ts)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const c of clusters) {
      const span = c.end - c.start;
      ms += span;
      const device = c.devices.length === 1 && c.devices[0] === 'phone-pocket' ? 'phone-pocket' : null;
      ins.run(c.start, c.end, span, JSON.stringify(c.modes), JSON.stringify(c.evidence), device, BACKFILL_METHOD, now);
    }
    setMeta(BACKFILL_FLAG, JSON.stringify({ computedTs: now, sessions: clusters.length, ms, since }));
  })();
  resetStudyMemo();
  return { computed: true, sessions: clusters.length, ms };
}

interface Labeled { date: string; dow: number; hour: number }
interface TrackedPiece extends Piece, Labeled {}
interface EstPiece extends Interval, Labeled { device: string; modes: Record<string, number> }
interface Base {
  now: number;
  today: string;
  since: number | null;
  tracked: TrackedPiece[];
  estimated: EstPiece[];
  rows: StudySessionRow[];
  segments: number;
  trackedSessions: Array<{ start: number; end: number }>;
}

const hourLabels = new Map<number, Labeled>();
function label(ms: number): Labeled {
  const h = Math.floor(ms / 3_600_000);
  let l = hourLabels.get(h);
  if (!l) {
    const p = tzParts(h * 3_600_000, STUDY_TZ);
    l = { date: p.date, dow: p.dow, hour: p.hour };
    if (hourLabels.size > 200_000) hourLabels.clear();
    hourLabels.set(h, l);
  }
  return l;
}

function sortedEntries(rec: Record<string, number>): Array<[string, number]> {
  return Object.entries(rec).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
}

function row(start: number, end: number, activeMs: number, modes: Record<string, number>, devices: string[], estimated: boolean): StudySessionRow {
  return {
    start, end, activeMs: Math.round(activeMs),
    date: tzParts(start).date, startLocal: localHHMM(start), endLocal: localHHMM(end),
    modes: sortedEntries(modes).map(([mode, ms]) => ({ mode: (isStudyMode(mode) ? mode : 'other') as StudyMode, ms: Math.round(ms) })),
    devices: devices as Array<StudyDevice | 'unknown'>,
    estimated,
  };
}

function loadSegments(): Seg[] {
  if (!tableExists('study_segments')) return [];
  return (q('SELECT client_id, device, mode, start_ts, end_ts FROM study_segments').all() as
    { client_id: string; device: string; mode: string; start_ts: number; end_ts: number }[])
    .map((r) => ({ clientId: r.client_id, device: r.device, mode: r.mode, start: r.start_ts, end: r.end_ts }));
}

interface FrozenRow { start_ts: number; end_ts: number; modes_json: string; device: string | null }
function loadFrozen(): EvidenceCluster[] {
  if (!tableExists('study_estimates')) return [];
  return (q('SELECT start_ts, end_ts, modes_json, device FROM study_estimates ORDER BY start_ts').all() as FrozenRow[]).map((r) => {
    let modes: Record<string, number> = {};
    try { modes = JSON.parse(r.modes_json) ?? {}; } catch {  }
    return { start: r.start_ts, end: r.end_ts, modes, evidence: {}, devices: [r.device ?? 'unknown'] };
  });
}

function gapFill(now: number, since: number | null, segs: Seg[], frozen: EvidenceCluster[]): EvidenceCluster[] {
  if (since == null) return [];
  const pad = (x: Interval) => ({ start: x.start - COVER_PAD_MS, end: x.end + COVER_PAD_MS });
  const coverage = unionIntervals([...segs.map(pad), ...frozen.map(pad)]);
  const ev = evidenceRows(since - MAX_SEGMENT_AGE_MS, now + FUTURE_SKEW_MS, { srs: false }).filter((e) => !covers(coverage, e.at));
  return clusterEvidence(ev).map((c) => ({
    ...c, devices: [c.devices.length === 1 && c.devices[0] === 'phone-pocket' ? 'phone-pocket' : 'unknown'],
  }));
}

function computeBase(now: number): Base {
  const since = trackingSince();
  const segs = loadSegments();
  const pieces = unionAttribute(segs);
  const tracked: TrackedPiece[] = [];
  for (const p of pieces) for (const h of splitAtHours(p)) tracked.push({ ...h, ...label(h.start) });
  const trackedUnion = unionIntervals(pieces);

  const rows: StudySessionRow[] = [];
  const sessions = mergeSessions(pieces);
  for (const s of sessions) {
    rows.push(row(s.start, s.end, s.activeMs, s.modes, sortedEntries(s.devices).map(([d]) => d), false));
  }

  const frozen = loadFrozen();

  const gapMask = unionIntervals([...trackedUnion, ...frozen.map((c) => ({ start: c.start, end: c.end }))]);
  const clusters: Array<[EvidenceCluster, Interval[]]> = [
    ...frozen.map((c): [EvidenceCluster, Interval[]] => [c, trackedUnion]),
    ...gapFill(now, since, segs, frozen).map((c): [EvidenceCluster, Interval[]] => [c, gapMask]),
  ];
  const estimated: EstPiece[] = [];
  for (const [c, mask] of clusters) {
    const left = subtractIntervals([{ start: c.start, end: c.end }], mask);
    const ms = left.reduce((s, x) => s + x.end - x.start, 0);
    if (ms <= 0) continue;
    const total = Object.values(c.modes).reduce((s, v) => s + v, 0);
    const frac: Record<string, number> = total > 0
      ? Object.fromEntries(Object.entries(c.modes).map(([m, v]) => [isStudyMode(m) ? m : 'other', v / total]))
      : { other: 1 };
    const device = c.devices[0] ?? 'unknown';
    for (const x of left) for (const h of splitAtHours(x)) estimated.push({ ...h, ...label(h.start), device, modes: frac });
    rows.push(row(left[0].start, left[left.length - 1].end, ms,
      Object.fromEntries(Object.entries(frac).map(([m, f]) => [m, f * ms])), [device], true));
  }
  rows.sort((a, b) => b.start - a.start || Number(a.estimated) - Number(b.estimated));
  return {
    now, today: tzParts(now).date, since, tracked, estimated, rows, segments: segs.length,
    trackedSessions: sessions.map((s) => ({ start: s.start, end: s.end })),
  };
}

function base(now: number): Base {
  const segInfo = tableExists('study_segments')
    ? q('SELECT COUNT(*) n, MAX(updated_ts) u FROM study_segments').get() as { n: number; u: number | null }
    : { n: 0, u: null };
  const est = tableExists('study_estimates') ? (q('SELECT COUNT(*) n FROM study_estimates').get() as { n: number }).n : 0;
  const key = `${Math.floor(now / 60_000)}|${segInfo.n}|${segInfo.u}|${est}|${getMeta('study_tracking_since')}`;
  if (memo && memo.key === key) return { ...memo.base, now, today: tzParts(now).date };
  const b = computeBase(now);
  memo = { key, base: b };
  return b;
}

const zero = (): StudySplit => ({ trackedMs: 0, estimatedMs: 0 });
const emptyGrid = () => Array.from({ length: 7 }, () => new Array<number>(24).fill(0));

export function parseRange(raw: unknown): StudyRange {
  return typeof raw === 'string' && (STUDY_RANGES as readonly string[]).includes(raw) ? raw as StudyRange : '30d';
}

export function studySummary(opts: { range?: unknown; now?: number } = {}): StudySummary {
  const now = opts.now ?? Date.now();
  const range = parseRange(opts.range);
  const b = base(now);
  const today = b.today;
  const d7 = addLocalDays(today, -6), d30 = addLocalDays(today, -29);

  let from: string;
  if (range === 'all') {
    let first = today;
    for (const p of b.tracked) if (p.date < first) first = p.date;
    for (const p of b.estimated) if (p.date < first) first = p.date;
    const floor = addLocalDays(today, -365);
    from = first < floor ? floor : first;
  } else {
    from = addLocalDays(today, -(Number(range.replace('d', '')) - 1));
  }

  const totals = { today: zero(), d7: zero(), d30: zero(), all: zero() };
  const daily = new Map<string, StudySplit>();
  for (let d = from; d <= today; d = addLocalDays(d, 1)) daily.set(d, zero());
  const heat = { tracked: emptyGrid(), estimated: emptyGrid() };
  const byMode = new Map<StudyMode, StudySplit>();
  const byDevice = new Map<string, StudySplit>();
  const trackedDays = new Map<string, number>();
  const bump = <K>(m: Map<K, StudySplit>, k: K, key: keyof StudySplit, ms: number) => {
    let v = m.get(k);
    if (!v) { v = zero(); m.set(k, v); }
    v[key] += ms;
  };
  const addTotals = (date: string, key: keyof StudySplit, ms: number) => {
    totals.all[key] += ms;
    if (date >= d30) totals.d30[key] += ms;
    if (date >= d7) totals.d7[key] += ms;
    if (date === today) totals.today[key] += ms;
  };

  for (const p of b.tracked) {
    const ms = p.end - p.start;
    addTotals(p.date, 'trackedMs', ms);
    trackedDays.set(p.date, (trackedDays.get(p.date) ?? 0) + ms);
    if (p.date < from || p.date > today) continue;
    daily.get(p.date)!.trackedMs += ms;
    heat.tracked[p.dow][p.hour] += ms;
    bump(byMode, (isStudyMode(p.mode) ? p.mode : 'other') as StudyMode, 'trackedMs', ms);
    bump(byDevice, p.device, 'trackedMs', ms);
  }
  for (const p of b.estimated) {
    const ms = p.end - p.start;
    addTotals(p.date, 'estimatedMs', ms);
    if (p.date < from || p.date > today) continue;
    daily.get(p.date)!.estimatedMs += ms;
    heat.estimated[p.dow][p.hour] += ms;
    for (const [m, f] of Object.entries(p.modes)) bump(byMode, m as StudyMode, 'estimatedMs', ms * f);
    bump(byDevice, p.device, 'estimatedMs', ms);
  }

  const round = (s: StudySplit): StudySplit => ({ trackedMs: Math.round(s.trackedMs), estimatedMs: Math.round(s.estimatedMs) });
  return {
    tz: STUDY_TZ,
    now,
    today,
    trackingSince: b.since,
    range,
    totals: { today: round(totals.today), d7: round(totals.d7), d30: round(totals.d30), all: round(totals.all) },
    daily: [...daily.entries()].map(([date, s]) => ({ date, ...round(s) })).slice(-366),
    heatmap: { tracked: heat.tracked.map((r) => r.map(Math.round)), estimated: heat.estimated.map((r) => r.map(Math.round)) },
    byMode: [...byMode.entries()]
      .map(([mode, s]) => ({ mode, group: MODE_GROUP[mode] ?? 'other', ...round(s) }))
      .filter((m) => m.trackedMs + m.estimatedMs > 0)
      .sort((a, b2) => b2.trackedMs - a.trackedMs || b2.estimatedMs - a.estimatedMs || STUDY_MODES.indexOf(a.mode) - STUDY_MODES.indexOf(b2.mode)),
    byDevice: [...byDevice.entries()]
      .map(([device, s]) => ({ device: device as StudyDevice | 'unknown', ...round(s) }))
      .filter((d) => d.trackedMs + d.estimatedMs > 0)
      .sort((a, b2) => b2.trackedMs - a.trackedMs || b2.estimatedMs - a.estimatedMs),
    sessions: b.rows.slice(0, 30),
    daysLast30: daysActive(trackedDays, today, 30),
    segments: b.segments,
  };
}

export function studyToday(now = Date.now()): StudyToday {
  const b = base(now);
  const midnight = localMidnightMs(b.today);
  let trackedMs = 0, estimatedMs = 0, lastEnd: number | null = null;
  for (const p of b.tracked) {
    if (p.date !== b.today) continue;
    trackedMs += p.end - p.start;
    lastEnd = lastEnd == null ? p.end : Math.max(lastEnd, p.end);
  }
  for (const p of b.estimated) if (p.date === b.today) estimatedMs += p.end - p.start;
  return {
    date: b.today,
    trackedMs: Math.round(trackedMs),
    estimatedMs: Math.round(estimatedMs),
    sessions: b.trackedSessions.filter((s) => s.end > midnight).length,
    lastEnd,
  };
}

export function studySessions(opts: { before?: unknown; limit?: unknown; now?: number } = {}): { sessions: StudySessionRow[]; nextBefore: number | null } {
  const b = base(opts.now ?? Date.now());
  const before = Number(opts.before);
  const lim = Number(opts.limit);
  const limit = Number.isFinite(lim) ? clamp(Math.round(lim), 1, 200) : 50;
  const rows = Number.isFinite(before) && before > 0 ? b.rows.filter((r) => r.start < before) : b.rows;
  const page = rows.slice(0, limit);
  return { sessions: page, nextBefore: rows.length > limit ? page[page.length - 1].start : null };
}
