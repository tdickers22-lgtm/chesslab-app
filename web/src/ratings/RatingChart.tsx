import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';

export interface Point { ts: number; rating: number }
const W = 640, H = 120, NONE: readonly Point[] = [];
const day = (ts: number, year: boolean) => new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) });

export function useHistory(section: string, seen: number | undefined): Point[] | 'failed' | null {
  const [got, set] = useState<{ section: string; points: Point[] | 'failed' } | null>(null);
  useEffect(() => {
    let live = true;
    api<{ points: Point[] }>(`/ratings/history?section=${encodeURIComponent(section)}`, { signal: AbortSignal.timeout(15_000) })
      .then((r) => { if (live) set({ section, points: r.points }); }).catch(() => { if (live) set({ section, points: 'failed' }); });
    return () => { live = false; };
  }, [section, seen]);
  return got?.section === section ? got.points : null;
}

export default function RatingChart({ points: got, label, days }: { points: readonly Point[] | 'failed'; label: string; days?: number }) {
  const points = got === 'failed' ? NONE : got;
  const [at, setAt] = useState<number | null>(null);
  const own = useMemo(() => {
    const from = days ? Date.now() - days * 86_400_000 : -Infinity, shown = points.filter((p) => p.ts >= from);

    const by = new Map(shown.map((p) => [new Date(p.ts).toDateString(), p]));
    return by.size >= 8 || shown.length > 400 ? [...by.values()] : shown;
  }, [points, days]);
  if (got === 'failed') return <p className="ui-muted">The line could not be loaded. Open this again in a moment.</p>;
  if (own.length < 2) return <p className="ui-muted">{points.length < 2 ? 'There is no line to draw yet.' : own.length ? 'One answer in this time.' : 'No answers in this time.'}</p>;
  const r = own.map((p) => p.rating), pad = Math.max(20, (Math.max(...r) - Math.min(...r)) * 0.15);
  const lo = Math.floor((Math.min(...r) - pad) / 10) * 10, hi = Math.ceil((Math.max(...r) + pad) / 10) * 10, t0 = own[0].ts, t1 = own[own.length - 1].ts;

  const even = t1 - t0 < 86_400_000;
  const x = (i: number) => 4 + (W - 8) * (even ? i / (own.length - 1) : (own[i].ts - t0) / (t1 - t0)), y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const year = new Date(t0).getFullYear() !== new Date(t1).getFullYear(), p = at === null ? null : own[at];
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), want = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    own.forEach((_, i) => { if (Math.abs(x(i) - want) < Math.abs(x(best) - want)) best = i; });
    setAt(best);
  };
  return (
    <figure className="rt-chart">
      <div className="rt-plot">
        <div className="rt-y" aria-hidden><span>{hi}</span><span>{lo}</span></div>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${label}: from ${own[0].rating} to ${own[own.length - 1].rating}, between ${Math.min(...r)} and ${Math.max(...r)}`} onPointerMove={move} onPointerLeave={() => setAt(null)}>
          <path d={own.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(q.rating).toFixed(1)}`).join('')} />
          {at !== null && <line x1={x(at)} x2={x(at)} y1={0} y2={H} />}
        </svg>
      </div>
      <figcaption><span>{day(t0, year)}</span><b>{p ? `${p.rating} on ${day(p.ts, year)}` : ''}</b><span>{day(t1, year)}</span></figcaption>
    </figure>
  );
}
