import { usePhone } from '../../lib/usePhone';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errText } from '../../lib/api';
import { spentTip, splitScale, type SplitRow, type SplitScale } from '../../lib/studyTimeView';
import {
  DEVICE_LABEL, GROUP_LABEL, MODE_LABEL, fmtStudyDuration,
  type StudyGroup, type StudyRange, type StudySessionRow, type StudySummary,
} from '../../../../shared/study';
import { Segmented } from '../../ui/Tabs';
import { Button } from '../../ui/Button';
import Stat from '../../ui/Stat';
import Spinner from '../../ui/Spinner';

const RANGES: ReadonlyArray<{ value: StudyRange; label: string }> = [
  { value: '7d', label: '7 d' }, { value: '30d', label: '30 d' }, { value: '90d', label: '90 d' }, { value: 'all', label: 'All' },
];
const RANGE_TITLE: Record<StudyRange, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', all: 'Since the start' };
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DOW_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const GROUP_ORDER: StudyGroup[] = ['train', 'play', 'study', 'games', 'other'];
const MIN = 60_000;

function dayLabel(date: string, withWeekday = true): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', ...(withWeekday ? { weekday: 'short' } : {}),
  }).replace(/,/g, '');
}

function clock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}
const hour12 = (h: number) => `${h % 12 === 0 ? 12 : h % 12}`;
const ampm = (h: number) => (h % 24 < 12 ? 'am' : 'pm');

function busiestWindow(grid: number[][]): string | null {
  const total = grid.flat().reduce((s, v) => s + v, 0);
  if (total < 3 * 60 * MIN) return null;
  let best = { d: 0, h: 0, ms: -1 };
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 23; h++) {
      const ms = grid[d][h] + grid[d][h + 1];
      if (ms > best.ms) best = { d, h, ms };
    }
  }
  const { d, h } = best;
  const part = h < 5 ? 'nights' : h < 12 ? 'mornings' : h < 17 ? 'afternoons' : h < 21 ? 'evenings' : 'nights';
  const end = h + 2;
  const span = ampm(h) === ampm(end) ? `${hour12(h)} to ${hour12(end)} ${ampm(end)}` : `${hour12(h)} ${ampm(h)} to ${hour12(end)} ${ampm(end)}`;
  return `You study most on ${DOW_LONG[d]} ${part}, ${span}.`;
}

function tileValue(tracked: number): string { return tracked >= MIN ? fmtStudyDuration(tracked) : '0 min'; }

function DailyBars({ daily, range }: { daily: StudySummary['daily']; range: StudyRange }) {
  const n = daily.length, phone = usePhone();
  if (n === 0) return <div className="pg-empty">No days in this range.</div>;
  const W = phone ? 360 : 640, H = 170, L = 34, R = 8, T = 10, B = 22;
  const max = Math.max(...daily.map((d) => d.trackedMs + d.estimatedMs), 30 * MIN);
  const topMin = Math.ceil(max / MIN);
  const step = topMin <= 60 ? 15 : topMin <= 180 ? 30 : 60;
  const top = Math.ceil(topMin / step) * step * MIN;
  const slot = (W - L - R) / n;
  const bw = Math.max(1.5, Math.min(26, slot * 0.72));
  const x = (i: number) => L + i * slot + (slot - bw) / 2;
  const y = (ms: number) => T + (H - T - B) * (1 - ms / top);
  const every = n <= 7 ? 1 : (n <= 31 ? 5 : n <= 92 ? 14 : 30) * (phone ? 2 : 1);
  return (
    <svg preserveAspectRatio="xMinYMid meet" viewBox={`0 0 ${W} ${H}`} className="pg-svg pg-days" role="img" aria-label="Study time per day">
      <defs>
        <pattern id="st-stripe" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" className="st-stripe-bg" />
          <rect width="3" height="6" className="st-stripe-fg" />
        </pattern>
      </defs>
      {[0, top / 2, top].map((g, k) => (
        <g key={k}>
          <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} className={k === 0 ? 'pg-grid base' : 'pg-grid'} />
          <text x={L - 5} y={y(g) + 3} textAnchor="end" className="pg-axis">
            {g === 0 ? '0' : g >= 60 * MIN ? `${+(g / (60 * MIN)).toFixed(1)}h` : `${Math.round(g / MIN)}m`}
          </text>
        </g>
      ))}
      {daily.map((d, i) => {
        const yt = y(d.trackedMs);
        const ye = y(d.trackedMs + d.estimatedMs);
        return (
          <g key={d.date}>
            <title>{spentTip(dayLabel(d.date), d.trackedMs, d.estimatedMs)}</title>
            <rect x={L + i * slot} y={T} width={slot} height={H - T - B} className="pg-hit" />
            {d.trackedMs > 0 && <rect x={x(i)} y={yt} width={bw} height={Math.max(0, y(0) - yt)} rx={Math.min(2, bw / 3)} className="st-bar" />}
            {d.estimatedMs > 0 && <rect x={x(i)} y={ye} width={bw} height={Math.max(0, yt - ye)} rx={Math.min(2, bw / 3)} fill="url(#st-stripe)" />}
            {(i % every === 0 || i === n - 1) && (n - 1 - i >= every / 2 || i === n - 1) && (
              <text x={i === n - 1 && n > 7 ? W - R : x(i) + bw / 2} y={H - 6} textAnchor={i === n - 1 && n > 7 ? 'end' : 'middle'} className="pg-axis">
                {n <= 7 ? DOW[(new Date(`${d.date}T12:00:00Z`).getUTCDay() + 6) % 7] : dayLabel(d.date, false)}
              </text>
            )}
          </g>
        );
      })}
      {range === 'all' && n >= 366 && <text x={W - R} y={T + 8} textAnchor="end" className="pg-axis">last 366 days</text>}
    </svg>
  );
}

function Heatmap({ tracked, estimated, withEst }: { tracked: number[][]; estimated: number[][]; withEst: boolean }) {
  const grid = tracked.map((row, d) => row.map((v, h) => v + (withEst ? estimated[d][h] : 0)));
  const max = Math.max(...grid.flat(), 0);
  const level = (v: number) => (v <= 0 || max <= 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)));
  return (
    <div className="st-heat-scroll">
      <div className="st-heat">
        <span />
        {Array.from({ length: 24 }, (_, h) => (
          <span key={h} className="st-hour">{h % 3 === 0 ? `${hour12(h)}${h < 12 ? 'a' : 'p'}` : ''}</span>
        ))}
        {grid.map((row, d) => (
          <div key={d} className="st-heat-row">
            <span className="st-dow">{DOW[d]}</span>
            {row.map((v, h) => {
              const est = withEst ? estimated[d][h] : 0;
              return <span key={h} className={`st-cell lvl-${level(v)}`} title={spentTip(`${DOW[d]} ${hour12(h)} ${ampm(h)}`, v - est, est, ' + ')} />;
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function SplitBars({ rows, scale }: { rows: SplitRow[]; scale?: SplitScale }) {
  const { max, total } = scale ?? splitScale(rows);
  return (
    <div className="st-split">
      {rows.map((r) => (
        <div key={r.key} className="st-split-row">
          <span className="st-split-label">{r.label}</span>
          <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="st-split-bar" aria-hidden="true">
            <rect x="0" y="0" width={(r.trackedMs / max) * 100} height="10" className="st-bar" />
            <rect x={(r.trackedMs / max) * 100} y="0" width={(r.estimatedMs / max) * 100} height="10" fill="url(#st-stripe-split)" className="st-bar-est" />
          </svg>
          <span className="st-split-v">
            {r.trackedMs >= MIN ? fmtStudyDuration(r.trackedMs) : r.estimatedMs >= MIN ? '' : 'under 1 min'}
            {r.estimatedMs >= MIN && <em>{r.trackedMs >= MIN ? ' +' : '~'}{fmtStudyDuration(r.estimatedMs)}</em>}
            {total > 0 && r.trackedMs > 0 && <b>{Math.round((r.trackedMs / total) * 100)}%</b>}
          </span>
        </div>
      ))}
    </div>
  );
}

function ModeSplit({ byMode }: { byMode: StudySummary['byMode'] }) {
  if (byMode.length === 0) return <div className="pg-empty">Nothing in this range.</div>;
  const scale = splitScale(byMode);
  return (
    <div className="st-groups">
      {GROUP_ORDER.map((g) => {
        const rows = byMode.filter((m) => m.group === g);
        if (rows.length === 0) return null;
        return (
          <div key={g}>
            <div className="st-group-name">{GROUP_LABEL[g]}</div>
            <SplitBars rows={rows.map((m) => ({ key: m.mode, label: MODE_LABEL[m.mode] ?? m.mode, trackedMs: m.trackedMs, estimatedMs: m.estimatedMs }))} scale={scale} />
          </div>
        );
      })}
    </div>
  );
}

function SessionRows({ rows }: { rows: StudySessionRow[] }) {
  return (
    <div className="pg-table-wrap">
      <table className="data pg-table st-sessions">
        <thead><tr><th>Date</th><th>Time</th><th>Active</th><th>What</th><th>Device</th></tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={`${s.estimated ? 'e' : 't'}-${s.start}`} className={s.estimated ? 'is-est' : ''}>
              <td>{dayLabel(s.date)}</td>
              <td className="num">{clock(s.startLocal)}<span className="st-end"> to {clock(s.endLocal)}</span></td>
              <td className="num">
                {s.estimated && s.activeMs >= MIN ? `~${fmtStudyDuration(s.activeMs)}` : fmtStudyDuration(s.activeMs)}
                {s.estimated && <span className="tag st-tag">estimate</span>}
              </td>
              <td>{s.modes.slice(0, 3).map((m) => MODE_LABEL[m.mode] ?? m.mode).join(', ')}</td>
              <td>{s.devices.map((d) => DEVICE_LABEL[d] ?? d).join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function StudySection() {
  const [range, setRange] = useState<StudyRange>('30d');
  const [data, setData] = useState<StudySummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [withEst, setWithEst] = useState(false);
  const [older, setOlder] = useState<StudySessionRow[]>([]);
  const [olderNext, setOlderNext] = useState<number | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const pageGen = useRef(0);
  const olderShown = useRef(0);
  olderShown.current = older.length;

  const load = useCallback(() => {
    api<StudySummary>(`/study/summary?range=${range}`)
      .then((s) => {
        const gen = ++pageGen.current;
        const want = olderShown.current;
        const last = s.sessions[s.sessions.length - 1];
        setData(s);
        setErr(null);
        setOlder([]);
        setOlderNext(undefined);
        setLoadingOlder(false);
        if (want <= 0 || !last) return;
        setLoadingOlder(true);
        api<{ sessions: StudySessionRow[]; nextBefore: number | null }>(`/study/sessions?before=${last.start}&limit=${Math.min(200, want)}`)
          .then((r) => { if (gen === pageGen.current) { setOlder(r.sessions); setOlderNext(r.nextBefore); } })
          .catch(() => {  })
          .finally(() => { if (gen === pageGen.current) setLoadingOlder(false); });
      })
      .catch((e) => setErr(errText(e)));
  }, [range]);

  useEffect(() => {
    load();
    const onFocus = () => { if (document.visibilityState === 'visible') load(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [load]);

  const sessions = useMemo(() => [...(data?.sessions ?? []), ...older], [data, older]);
  const canShowOlder = olderNext === undefined ? (data?.sessions.length ?? 0) >= 30 : olderNext !== null;

  const showOlder = () => {
    const last = sessions[sessions.length - 1];
    if (!last || loadingOlder) return;
    setLoadingOlder(true);
    const gen = pageGen.current;
    api<{ sessions: StudySessionRow[]; nextBefore: number | null }>(`/study/sessions?before=${last.start}&limit=30`)
      .then((r) => { if (gen === pageGen.current) { setOlder((o) => [...o, ...r.sessions]); setOlderNext(r.nextBefore); } })
      .catch(() => { if (gen === pageGen.current) setOlderNext(null); })
      .finally(() => { if (gen === pageGen.current) setLoadingOlder(false); });
  };

  if (err && !data) return <p className="pg-err">Could not load study time: {err}</p>;
  if (!data) return <Spinner label="Adding up your time" />;

  const t = data.totals;
  const empty = t.all.trackedMs + t.all.estimatedMs < MIN;
  const sentence = busiestWindow(data.heatmap.tracked);
  const anyEst = data.heatmap.estimated.flat().some((v) => v > 0);
  const estSub = (ms: number) => (ms >= MIN ? `+${fmtStudyDuration(ms)} estimated` : undefined);

  return (
    <>
      <svg width="0" height="0" className="pg-defs" aria-hidden="true">
        <defs>
          <pattern id="st-stripe-split" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="4" height="4" className="st-stripe-bg" />
            <rect width="2" height="4" className="st-stripe-fg" />
          </pattern>
        </defs>
      </svg>
      <p className="pg-lede">
        Counted while ChessLab is open and you are using it.
        {data.daysLast30 > 0 && <> <b>{data.daysLast30}</b> of the last 30 days had some.</>}
      </p>
      <div className="pg-stats">
        <Stat label="Today" value={tileValue(t.today.trackedMs)} sub={estSub(t.today.estimatedMs)} />
        <Stat label="7 days" value={tileValue(t.d7.trackedMs)} sub={estSub(t.d7.estimatedMs)} />
        <Stat label="30 days" value={tileValue(t.d30.trackedMs)} sub={estSub(t.d30.estimatedMs)} />
        <Stat label="All time" value={tileValue(t.all.trackedMs)} sub={estSub(t.all.estimatedMs)} />
      </div>

      {empty ? (
        <div className="pg-empty">Nothing yet. Time starts counting the next time you train.</div>
      ) : (
        <>
          <div className="pg-block">
            <div className="pg-block-head">
              <div>
                <h3 className="pg-block-title">{RANGE_TITLE[range]}</h3>
                <div className="pg-hint"><i className="st-key st-key-t" /> tracked <i className="st-key st-key-e" /> estimated</div>
              </div>
              <Segmented value={range} options={RANGES} onChange={setRange} label="Range" />
            </div>
            <DailyBars daily={data.daily} range={range} />
          </div>

          <div className="pg-block">
            <div className="pg-block-head">
              <div>
                <h3 className="pg-block-title">When you study</h3>
                <div className="pg-hint">Your local time, {RANGE_TITLE[range].toLowerCase()}.</div>
              </div>
              {anyEst && (
                <label className="pg-toggle">
                  <input type="checkbox" checked={withEst} onChange={(e) => setWithEst(e.target.checked)} /> Include estimates
                </label>
              )}
            </div>
            <Heatmap tracked={data.heatmap.tracked} estimated={data.heatmap.estimated} withEst={withEst} />
            {sentence && <p className="pg-note">{sentence}</p>}
          </div>

          <div className="pg-grid2">
            <div className="pg-block">
              <h3 className="pg-block-title">What you spend it on</h3>
              <ModeSplit byMode={data.byMode} />
            </div>
            <div className="pg-block">
              <h3 className="pg-block-title">Where</h3>
              {data.byDevice.length === 0 ? <div className="pg-empty">Nothing in this range.</div>
                : <SplitBars rows={data.byDevice.map((d) => ({ key: d.device, label: DEVICE_LABEL[d.device] ?? d.device, trackedMs: d.trackedMs, estimatedMs: d.estimatedMs }))} />}
            </div>
          </div>

          <div className="pg-block">
            <h3 className="pg-block-title">Sessions</h3>
            <div className="pg-hint">Breaks of 10 minutes or less stay in one session.</div>
            {sessions.length === 0 ? <div className="pg-empty">No sessions yet.</div> : <SessionRows rows={sessions} />}
            {canShowOlder && (
              <div className="pg-more">
                <Button variant="ghost" size="sm" onClick={showOlder} disabled={loadingOlder}>{loadingOlder ? 'Loading' : 'Show older'}</Button>
              </div>
            )}
          </div>
        </>
      )}

      <details className="pg-details">
        <summary>How this counts</summary>
        <p>
          Time counts while ChessLab is on screen and you are using it. After 5 minutes without a click, key or touch
          it stops, 15 minutes when a board is up and 20 during a spar game or an exam, so thinking counts. If you
          walk away, only the first minute after your last move counts. Two screens at once count once.
        </p>
        <p>
          Estimates come from your puzzle, review, lesson and game times from before tracking began, or from a screen
          that was not tracked (an old phone build). They are never added to measured time.
          {data.trackingSince ? ` Tracking began on ${new Date(data.trackingSince).toLocaleDateString('en-US', { timeZone: data.tz, month: 'long', day: 'numeric', year: 'numeric' })}.` : ''}
        </p>
      </details>
    </>
  );
}
