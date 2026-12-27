import { useCallback, useEffect, useMemo, useState } from 'react';
import { cachedGet, type DayActivity } from '../../lib/progressApi';

const WEEKS = 26;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function localISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function level(total: number): number {
  if (total <= 0) return 0;
  if (total < 4) return 1;
  if (total < 10) return 2;
  if (total < 20) return 3;
  return 4;
}
function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
function detail(info: DayActivity | undefined): string {
  if (!info || info.total === 0) return 'No training logged this day.';
  const p: string[] = [];
  if (info.standard) p.push(`${plural(info.standard, 'standard puzzle')} (${info.standardSolved} solved)`);
  if (info.blind) p.push(`${plural(info.blind, 'blind puzzle')} (${info.blindSolved} solved)`);
  if (info.rush) p.push(`${plural(info.rush, 'rush puzzle')} (${info.rushSolved} solved)`);
  if (info.coach) p.push(plural(info.coach, 'spar game'));
  return `${p.join(', ')}.`;
}

export default function ActivityCalendar() {
  const [days, setDays] = useState<Record<string, DayActivity> | null>(null);
  const [sel, setSel] = useState<string | null>(null);

  useEffect(() => {
    let dead = false;
    cachedGet<{ days: Record<string, DayActivity> }>('/model/activity')
      .then((d) => { if (!dead) { setDays(d.days); setSel(localISO(new Date())); } })
      .catch(() => { if (!dead) setDays({}); });
    return () => { dead = true; };
  }, []);

  const { columns, todayIso } = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - (WEEKS * 7 - 1));
    start.setDate(start.getDate() - start.getDay());
    const list: Date[] = [];
    for (const d = new Date(start); d <= today; d.setDate(d.getDate() + 1)) list.push(new Date(d));
    const cols: Date[][] = [];
    for (let i = 0; i < list.length; i += 7) cols.push(list.slice(i, i + 7));
    return { columns: cols, todayIso: localISO(today) };
  }, []);

  const atEnd = useCallback((e: HTMLDivElement | null) => { if (e) e.scrollLeft = e.scrollWidth; }, []);
  const totalDays = useMemo(() => Object.values(days ?? {}).reduce((a, d) => a + (d.total > 0 ? 1 : 0), 0), [days]);
  const totalActs = useMemo(() => Object.values(days ?? {}).reduce((a, d) => a + d.total, 0), [days]);

  if (!days) return <div className="pg-block"><h3 className="pg-block-title">Training days</h3><div className="pg-empty">Loading</div></div>;

  return (
    <div className="pg-block">
      <div className="pg-block-head">
        <h3 className="pg-block-title">Training days</h3>
        <span className="pg-hint">{plural(totalActs, 'attempt')} on {plural(totalDays, 'day')}</span>
      </div>
      <div className="cal-scroll" ref={atEnd}>
        <div className="cal-grid">
          {columns.map((col, ci) => {
            const month = col[0].getMonth();
            const prevMonth = ci > 0 ? columns[ci - 1][0].getMonth() : -1, short = ci === 0 && columns[2]?.[0].getMonth() !== month;
            return (
              <div className="cal-col" key={ci}>
                <div className="cal-month">{month !== prevMonth && !short ? MONTHS[month] : ''}</div>
                {Array.from({ length: 7 }).map((_, dow) => {
                  const d = col[dow];
                  if (!d) return <div className="cal-cell empty" key={dow} />;
                  const iso = localISO(d);
                  const info = days[iso];
                  return (
                    <button
                      type="button"
                      key={dow}
                      className={`cal-cell lvl-${level(info?.total ?? 0)}${iso === todayIso ? ' today' : ''}${iso === sel ? ' sel' : ''}`}
                      title={`${dayLabel(iso)}: ${detail(info)}`}
                      aria-label={`${dayLabel(iso)}: ${detail(info)}`}
                      onClick={() => setSel(iso)}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      <div className="cal-footer">
        <div className="cal-detail">
          {sel ? <><b>{dayLabel(sel)}</b>: {detail(days[sel])}</> : 'Pick a day to see what you trained.'}
        </div>
        <div className="cal-legend" aria-hidden="true">
          Less
          {[0, 1, 2, 3, 4].map((l) => <span key={l} className={`cal-cell lvl-${l}`} />)}
          More
        </div>
      </div>
    </div>
  );
}
