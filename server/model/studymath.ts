import { STUDY_TZ, SESSION_GAP_MS, DAY_COUNTS_MS } from '../../shared/study';

export interface Interval { start: number; end: number }

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

const DOW: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

interface Wall { y: number; m: number; d: number; hour: number; minute: number; second: number; dow: number }

function wall(ms: number, tz: string): Wall {
  const o: Record<string, string> = {};
  for (const p of fmt(tz).formatToParts(new Date(ms))) o[p.type] = p.value;
  const hour = Number(o.hour) % 24;
  return {
    y: Number(o.year), m: Number(o.month), d: Number(o.day), hour,
    minute: Number(o.minute), second: Number(o.second), dow: DOW[o.weekday] ?? 0,
  };
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const isoDate = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`;

export function tzParts(ms: number, tz = STUDY_TZ): { date: string; dow: number; hour: number; minute: number } {
  const w = wall(ms, tz);
  return { date: isoDate(w.y, w.m, w.d), dow: w.dow, hour: w.hour, minute: w.minute };
}

export function localHHMM(ms: number, tz = STUDY_TZ): string {
  const w = wall(ms, tz);
  return `${pad2(w.hour)}:${pad2(w.minute)}`;
}

export function tzOffsetMs(ms: number, tz = STUDY_TZ): number {
  const w = wall(ms, tz);
  const asUtc = Date.UTC(w.y, w.m - 1, w.d, w.hour, w.minute, w.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

export function localMidnightMs(date: string, tz = STUDY_TZ): number {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const t = guess - tzOffsetMs(guess, tz);
  return guess - tzOffsetMs(t, tz);
}

export function addLocalDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return isoDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

const HOUR_MS = 3_600_000;

export function splitAtHours<T extends Interval>(piece: T): T[] {
  const out: T[] = [];
  let s = piece.start;
  while (s < piece.end) {
    const next = Math.min(piece.end, (Math.floor(s / HOUR_MS) + 1) * HOUR_MS);
    out.push({ ...piece, start: s, end: next });
    s = next;
  }
  return out;
}

export interface Seg extends Interval { clientId: string; mode: string; device: string }
export interface Piece extends Interval { mode: string; device: string }

export function unionAttribute(segments: Seg[]): Piece[] {
  type Ev = { t: number; open: boolean; s: Seg };
  const evs: Ev[] = [];
  for (const s of segments) {
    if (!(s.end > s.start)) continue;
    evs.push({ t: s.start, open: true, s }, { t: s.end, open: false, s });
  }
  evs.sort((a, b) => a.t - b.t);
  const active = new Set<Seg>();
  const out: Piece[] = [];
  let i = 0;
  while (i < evs.length) {
    const t = evs[i].t;
    while (i < evs.length && evs[i].t === t) {
      const e = evs[i++];
      if (e.open) active.add(e.s); else active.delete(e.s);
    }
    if (i >= evs.length || active.size === 0) continue;
    const next = evs[i].t;
    let owner: Seg | null = null;
    for (const s of active) {
      if (!owner || s.start > owner.start || (s.start === owner.start && s.clientId > owner.clientId)) owner = s;
    }
    const last = out[out.length - 1];
    if (last && last.end === t && last.mode === owner!.mode && last.device === owner!.device) last.end = next;
    else out.push({ start: t, end: next, mode: owner!.mode, device: owner!.device });
  }
  return out;
}

export function unionIntervals(xs: Interval[]): Interval[] {
  const s = xs.filter((x) => x.end > x.start).map((x) => ({ start: x.start, end: x.end })).sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const x of s) {
    const last = out[out.length - 1];
    if (last && x.start <= last.end) last.end = Math.max(last.end, x.end);
    else out.push(x);
  }
  return out;
}

export function subtractIntervals<T extends Interval>(a: T[], b: Interval[]): T[] {
  const cover = unionIntervals(b);
  const out: T[] = [];
  for (const x of a) {
    let s = x.start;
    for (const c of cover) {
      if (c.end <= s) continue;
      if (c.start >= x.end) break;
      if (c.start > s) out.push({ ...x, start: s, end: c.start });
      s = Math.max(s, c.end);
      if (s >= x.end) break;
    }
    if (s < x.end) out.push({ ...x, start: s, end: x.end });
  }
  return out;
}

export function covers(merged: Interval[], t: number): boolean {
  let lo = 0, hi = merged.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (merged[mid].end < t) lo = mid + 1;
    else if (merged[mid].start > t) hi = mid - 1;
    else return true;
  }
  return false;
}

export interface StudySession extends Interval {
  activeMs: number;
  modes: Record<string, number>;
  devices: Record<string, number>;
}

export function mergeSessions(pieces: Piece[], gap = SESSION_GAP_MS): StudySession[] {
  const out: StudySession[] = [];
  for (const p of [...pieces].sort((a, b) => a.start - b.start)) {
    const ms = p.end - p.start;
    if (ms <= 0) continue;
    const cur = out[out.length - 1];
    if (cur && p.start - cur.end <= gap) {
      cur.end = Math.max(cur.end, p.end);
      cur.activeMs += ms;
      cur.modes[p.mode] = (cur.modes[p.mode] ?? 0) + ms;
      cur.devices[p.device] = (cur.devices[p.device] ?? 0) + ms;
    } else {
      out.push({ start: p.start, end: p.end, activeMs: ms, modes: { [p.mode]: ms }, devices: { [p.device]: ms } });
    }
  }
  return out;
}

export interface Evidence extends Interval {
  mode: string;
  source: string;

  at: number;
  device?: string;
}
export interface EvidenceCluster extends Interval {
  modes: Record<string, number>;
  evidence: Record<string, number>;
  devices: string[];
}

export function clusterEvidence(xs: Evidence[], gap = SESSION_GAP_MS): EvidenceCluster[] {
  const out: EvidenceCluster[] = [];
  for (const e of [...xs].filter((x) => x.end >= x.start).sort((a, b) => a.start - b.start)) {
    const cur = out[out.length - 1];
    const ms = Math.max(1, e.end - e.start);
    if (cur && e.start - cur.end <= gap) {
      cur.end = Math.max(cur.end, e.end);
      cur.modes[e.mode] = (cur.modes[e.mode] ?? 0) + ms;
      cur.evidence[e.source] = (cur.evidence[e.source] ?? 0) + 1;
      if (!cur.devices.includes(e.device ?? 'unknown')) cur.devices.push(e.device ?? 'unknown');
    } else {
      out.push({ start: e.start, end: e.end, modes: { [e.mode]: ms }, evidence: { [e.source]: 1 }, devices: [e.device ?? 'unknown'] });
    }
  }
  return out;
}

export function daysActive(dayMs: Map<string, number>, today: string, n = 30): number {
  let k = 0;
  for (let i = 0; i < n; i++) if ((dayMs.get(addLocalDays(today, -i)) ?? 0) >= DAY_COUNTS_MS) k++;
  return k;
}
