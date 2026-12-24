import { expectedPoints, type Rating } from '../../../shared/parity/expected';

export type Side = 'w' | 'b';

export type ErrorLabel = 'inaccuracy' | 'mistake' | 'miss' | 'blunder';
const ERROR_LABELS: ReadonlySet<string> = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);

export const SNAP_SECONDS = 4;
export const LONG_SECONDS = 60;

export const CLOCK_CAP_SECONDS = 120;

export interface TimelineInput {

  series?: Array<number | null> | null;

  evals?: Array<{ ply: number; cp: number }> | null;

  rating?: Rating;
  sans: string[];
  startFen?: string | null;
  userColor: Side;
  clocks?: Array<{ ply: number; side: Side; seconds: number; think: number | null }> | null;

  errors?: Array<{ ply: number; label: ErrorLabel; open?: boolean }> | null;
  keyMoments?: Array<{ ply: number; kind: 'mine' | 'missed' }> | null;
}

export function errorMarks(
  moves: ReadonlyArray<{ ply: number; cls: string }>, settled: ReadonlySet<number> | null, his: Side, startFen?: string | null,
): NonNullable<TimelineInput['errors']> {
  const first: Side = startFen?.split(' ')[1] === 'b' ? 'b' : 'w';
  return moves.flatMap(({ ply, cls }) => {
    if ((ply % 2 === 1) !== (his === first) || !ERROR_LABELS.has(cls)) return [];
    return [{ ply, label: cls as ErrorLabel, ...(settled && !settled.has(ply) && { open: true }) }];
  });
}

export interface TimelineDims {
  width: number;

  esHeight: number;

  clockHeight: number;
  gap?: number;
  padX?: number;
  padY?: number;
}

export interface TimelinePoint {

  ply: number;

  es: number | null;
  esBefore: number | null;
  x: number;
  y: number | null;
  san: string;
  label: string;
  mover: Side;
  mine: boolean;
  think: number | null;
}

export interface TimelineMarker {
  ply: number;
  kind: ErrorLabel | 'moment';
  momentKind?: 'mine' | 'missed';
  open?: boolean;
  x: number;
  y: number;
}

export interface ClockBar {
  ply: number;
  side: Side;
  mine: boolean;
  seconds: number;
  flag: 'snap' | 'long' | null;
  x: number;

  y: number;
  h: number;
}

export interface TimelineModel {
  width: number;
  height: number;
  esTop: number;
  esHeight: number;
  clockTop: number;
  clockHeight: number;
  n: number;

  points: TimelinePoint[];

  start: { x: number; y: number | null; es: number | null };

  path: string;

  area: string;
  midY: number;
  markers: TimelineMarker[];
  clockBars: ClockBar[];
}

export function plyLabel(ply: number, san: string, startFen?: string | null): string {
  const parts = (startFen ?? '').split(' ');
  const startNo = Number(parts[5]) || 1;
  const idx = ply - 1 + (parts[1] === 'b' ? 1 : 0);
  const moveNo = startNo + Math.floor(idx / 2);
  return idx % 2 === 0 ? `${moveNo}.${san}` : `${moveNo}...${san}`;
}

export function moverOf(ply: number, startFen?: string | null): Side {
  const blackFirst = (startFen ?? '').split(' ')[1] === 'b';
  return (ply % 2 === 1) !== blackFirst ? 'w' : 'b';
}

export function seriesFromEvals(evals: Array<{ ply: number; cp: number }>, n: number, user: Side, rating: Rating = null): Array<number | null> {
  const byPly = new Map(evals.map((e) => [e.ply, e.cp]));
  const out: Array<number | null> = [];
  for (let i = 0; i <= n; i++) {
    const cp = byPly.get(i + 1);
    if (cp === undefined || !Number.isFinite(cp)) { out.push(null); continue; }
    out.push(expectedPoints(user === 'w' ? cp : -cp, rating));
  }
  return out;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

export function buildTimeline(input: TimelineInput, dims: TimelineDims): TimelineModel {
  const n = input.sans.length;
  const padX = dims.padX ?? 2;
  const padY = dims.padY ?? 3;
  const gap = dims.clockHeight > 0 ? dims.gap ?? 4 : 0;
  const esTop = 0;
  const esHeight = dims.esHeight;
  const clockTop = esHeight + gap;
  const height = clockTop + dims.clockHeight;
  const span = Math.max(1, n);
  const xOf = (i: number) => padX + (i / span) * (dims.width - 2 * padX);
  const yOf = (es: number) => esTop + padY + (1 - Math.max(0, Math.min(1, es))) * (esHeight - 2 * padY);

  const raw = input.series && input.series.length ? input.series : seriesFromEvals(input.evals ?? [], n, input.userColor, input.rating);
  const esAt = (i: number): number | null => {
    const v = raw[i];
    return v === null || v === undefined || !Number.isFinite(v) ? null : v;
  };

  const thinkByPly = new Map<number, number | null>();
  for (const c of input.clocks ?? []) thinkByPly.set(c.ply, c.think);

  const points: TimelinePoint[] = [];
  for (let p = 1; p <= n; p++) {
    const es = esAt(p);
    const mover = moverOf(p, input.startFen);
    points.push({
      ply: p, es, esBefore: esAt(p - 1), x: xOf(p), y: es === null ? null : yOf(es),
      san: input.sans[p - 1], label: plyLabel(p, input.sans[p - 1], input.startFen), mover,
      mine: mover === input.userColor, think: thinkByPly.get(p) ?? null,
    });
  }
  const startEs = esAt(0);
  const start = { x: xOf(0), y: startEs === null ? null : yOf(startEs), es: startEs };

  const verts = [{ x: start.x, y: start.y }, ...points.map((pt) => ({ x: pt.x, y: pt.y }))];
  let path = '';
  let open = false;
  for (const v of verts) {
    if (v.y === null) { open = false; continue; }
    path += `${open ? 'L' : 'M'}${r1(v.x)},${r1(v.y)} `;
    open = true;
  }
  path = path.trim();
  const midY = yOf(0.5);
  let area = '';
  let run: Array<{ x: number; y: number }> = [];
  const flush = () => {
    if (run.length >= 2) {
      area += `M${r1(run[0].x)},${r1(midY)} ${run.map((v) => `L${r1(v.x)},${r1(v.y)}`).join(' ')} L${r1(run[run.length - 1].x)},${r1(midY)} Z `;
    }
    run = [];
  };
  for (const v of verts) {
    if (v.y === null) { flush(); continue; }
    run.push({ x: v.x, y: v.y });
  }
  flush();
  area = area.trim();

  const markers: TimelineMarker[] = [];
  const yAt = (ply: number) => {
    const es = esAt(ply) ?? esAt(ply - 1);
    return es === null ? midY : yOf(es);
  };
  for (const m of input.errors ?? []) {
    if (m.ply < 1 || m.ply > n) continue;
    markers.push({ ply: m.ply, kind: m.label, ...(m.open && { open: true }), x: xOf(m.ply), y: yAt(m.ply) });
  }
  for (const k of input.keyMoments ?? []) {
    if (k.ply < 1 || k.ply > n) continue;
    markers.push({ ply: k.ply, kind: 'moment', momentKind: k.kind, x: xOf(k.ply), y: yAt(k.ply) });
  }
  markers.sort((a, b) => a.ply - b.ply || (a.kind === 'moment' ? 1 : 0) - (b.kind === 'moment' ? 1 : 0));

  const clockBars: ClockBar[] = [];
  if (dims.clockHeight > 0) {
    const mid = clockTop + dims.clockHeight / 2;
    const half = dims.clockHeight / 2 - 1;
    for (const pt of points) {
      if (pt.think === null || pt.think === undefined || !Number.isFinite(pt.think)) continue;
      const secs = Math.max(0, pt.think);
      const h = Math.max(1, half * Math.sqrt(Math.min(secs, CLOCK_CAP_SECONDS) / CLOCK_CAP_SECONDS));
      clockBars.push({
        ply: pt.ply, side: pt.mover, mine: pt.mine, seconds: secs,
        flag: secs < SNAP_SECONDS ? 'snap' : secs >= LONG_SECONDS ? 'long' : null,
        x: pt.x, y: pt.mine ? mid - h : mid, h,
      });
    }
  }

  return { width: dims.width, height, esTop, esHeight, clockTop, clockHeight: dims.clockHeight, n, points, start, path, area, midY, markers, clockBars };
}

export function indexAt(model: TimelineModel, x: number, padX = 2): number {
  const span = Math.max(1, model.n);
  const frac = (x - padX) / Math.max(1, model.width - 2 * padX);
  return Math.max(0, Math.min(model.n, Math.round(frac * span)));
}

const pct = (es: number) => `${Math.round(es * 100)}%`;

export function hoverText(pt: TimelinePoint): string {
  const parts = [pt.label];
  if (pt.think !== null && Number.isFinite(pt.think)) parts.push(`${Math.round(pt.think)} s`);
  if (pt.esBefore !== null && pt.es !== null) parts.push(`${pct(pt.esBefore)} to ${pct(pt.es)}`);
  return parts.join(', ');
}
