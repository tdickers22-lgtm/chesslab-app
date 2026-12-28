import { useEffect, useMemo, useState } from 'react';
import { topOf, type GrowthView } from '../../../../shared/growth';
import type { CountPlace } from '../../../../shared/counts';
import { api } from '../../lib/api';
import EmptyState from '../../ui/EmptyState';
import { Page } from '../../ui/Page';
import Spinner from '../../ui/Spinner';
import { Stat } from '../../ui/Stat';
import { Segmented } from '../../ui/Tabs';
import './users.css';

type View = GrowthView & { problem: string | null };
type Range = 'month' | 'all';
const RANGES: ReadonlyArray<{ value: Range; label: string }> = [{ value: 'month', label: '30 days' }, { value: 'all', label: '90 days' }];
const PLACE: Record<CountPlace, string> = { web: 'Website', mac: 'Mac app', win: 'Windows app' };
const n = (v: number) => v.toLocaleString('en-US');
const people = (v: number) => (v === 1 ? '1 person' : `${n(v)} people`);
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const moment = (t: number) => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const W = 640, H = 140;

function DayChart({ days, label, line, said }: { days: ReadonlyArray<{ day: string; v: number }>; label: string; line?: boolean; said: (v: number) => string }) {
  const [at, setAt] = useState<number | null>(null);
  const top = topOf(Math.max(...days.map((d) => d.v), 0)), slot = W / Math.max(days.length, 1), y = (v: number) => H - (v / top) * H;
  const x = (i: number) => (i + 0.5) * slot, bar = Math.min(24, slot * 0.7), p = at === null ? null : days[at];
  const move = (e: React.PointerEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(days.length - 1, Math.floor((((e.clientX - b.left) / b.width) * W) / slot)))); };
  return (
    <figure className="us-chart">
      <div className="us-plot">
        <div className="us-y" aria-hidden><span>{n(top)}</span><span>{n(top / 2)}</span><span>0</span></div>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${label}. The last day: ${said(days[days.length - 1]?.v ?? 0)}.`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
          <line className="us-grid" x1={0} x2={W} y1={H / 2} y2={H / 2} />
          {at !== null && <rect className="us-at" x={at * slot} y={0} width={slot} height={H} />}
          {line && days.length > 1 ? <path d={days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.v).toFixed(1)}`).join('')} />
            : days.map((d, i) => d.v > 0 && <rect key={d.day} className="us-bar" x={x(i) - bar / 2} y={y(d.v)} width={bar} height={H - y(d.v)} />)}
        </svg>
      </div>
      <figcaption>{p ? <b>{dayName(p.day)}: {said(p.v)}</b> : <><span>{days[0] && dayName(days[0].day)}</span><span>{days.length > 1 && dayName(days[days.length - 1].day)}</span></>}</figcaption>
    </figure>
  );
}

export default function Users() {
  const [v, setV] = useState<View | 'failed' | null>(null), [range, setRange] = useState<Range>('month');
  useEffect(() => { let live = true; api<View>('/growth', { signal: AbortSignal.timeout(60_000) }).then((r) => { if (live) setV(r); }).catch(() => { if (live) setV('failed'); }); return () => { live = false; }; }, []);
  const days = useMemo(() => {
    if (!v || v === 'failed') return [];
    let before = v.users.total - v.days.reduce((a, d) => a + d.fresh, 0);
    const all = v.days.map((d) => ({ ...d, total: (before += d.fresh) }));
    return range === 'month' ? all.slice(-30) : all;
  }, [v, range]);
  if (v === 'failed') return <Page><EmptyState title="The numbers could not be loaded" body="Open this page again in a moment." /></Page>;
  if (!v) return <Page><Spinner label="Asking GitHub for the numbers" /></Page>;
  const visits = v.visits.days.map((d) => ({ day: d.day, v: d.people }));
  return (
    <Page className="us-page">
      {v.problem && <p className="ui-error" role="alert">{v.problem}</p>}
      <div className="us-stats">
        <Stat label="Users in all" value={n(v.users.total)} sub={v.users.week ? `${n(v.users.week)} new in 7 days` : 'none new in 7 days'} />
        <Stat label="Here today" value={n(v.active.today)} sub={`${n(v.active.yesterday)} yesterday`} />
        <Stat label="Here this week" value={n(v.active.week)} sub={`${n(v.active.lastWeek)} last week`} />
        <Stat label="Here this month" value={n(v.active.month)} />
      </div>
      {v.since !== null && <p className="ui-muted">Counting began on {dayName(new Date(v.since).toISOString().slice(0, 10))}. Somebody who had ChessLab before is counted the next time they open the newest version.</p>}

      <section className="ui-card" aria-labelledby="us-grow">
        <div className="us-head"><h2 className="ui-card-title" id="us-grow">Growth</h2><Segmented value={range} options={RANGES} onChange={setRange} label="Range" /></div>
        <h3>Users in all</h3>
        <DayChart line days={days.map((d) => ({ day: d.day, v: d.total }))} label="Users in all" said={(x) => (x === 1 ? '1 user' : `${n(x)} users`)} />
        <h3>Users who were here, day by day</h3>
        <DayChart days={days.map((d) => ({ day: d.day, v: d.active }))} label="Users who were here, day by day" said={people} />
        <details><summary>As a table</summary>
          <table className="us-table"><thead><tr><th>Day</th><th>Here</th><th>New</th><th>In all</th></tr></thead>
            <tbody>{[...days].reverse().map((d) => <tr key={d.day}><td>{dayName(d.day)}</td><td>{n(d.active)}</td><td>{n(d.fresh)}</td><td>{n(d.total)}</td></tr>)}</tbody></table>
        </details>
      </section>

      <section className="ui-card" aria-labelledby="us-where">
        <h2 className="ui-card-title" id="us-where">Website and app</h2>
        <table className="us-table"><thead><tr><th></th><th>Opened it</th><th>Became users</th><th>Here this week</th></tr></thead>
          <tbody>{v.places.map((p) => <tr key={p.place}><td>{PLACE[p.place]}</td><td>{n(p.opened)}</td><td>{n(p.users)}</td><td>{n(p.week)}</td></tr>)}</tbody></table>
        <p className="ui-muted">A user is somebody who typed in a chess.com name.</p>
        <p>{v.steps.oldEnough ? `Of ${people(v.steps.oldEnough)} who started at least a week ago, ${n(v.steps.back)} came back after that week.` : 'Whether they come back shows a week after the first users.'}</p>
      </section>

      <section className="ui-card" aria-labelledby="us-down">
        <h2 className="ui-card-title" id="us-down">Downloads of the app</h2>
        <table className="us-table"><thead><tr><th>Version</th><th>Mac</th><th>Windows</th></tr></thead>
          <tbody>{v.downloads.map((d) => <tr key={d.version}><td>{d.version}, {dayName(new Date(d.at).toISOString().slice(0, 10))}</td><td>{n(d.mac)}</td><td>{n(d.win)}</td></tr>)}</tbody></table>
        <p className="ui-muted">Our own test downloads are taken off. On Windows an update is a download too.</p>
      </section>

      <section className="ui-card" aria-labelledby="us-page">
        <h2 className="ui-card-title" id="us-page">Visitors of the app's page on GitHub</h2>
        {visits.length ? <DayChart days={visits} label="Visitors of the page, day by day" said={people} /> : <p>No visits yet.</p>}
        {!!v.visits.from.length && <table className="us-table"><thead><tr><th>They came from</th><th>People in 14 days</th></tr></thead>
          <tbody>{v.visits.from.map((f) => <tr key={f.name}><td>{f.name}</td><td>{n(f.people)}</td></tr>)}</tbody></table>}
      </section>

      <p className="ui-muted">{v.checked !== null && `Last looked at ${moment(v.checked)}. `}One browser or one computer is one user, so somebody with a phone and a laptop counts twice. A day ends at midnight GMT. Nobody's name or games are in these numbers.</p>
    </Page>
  );
}
