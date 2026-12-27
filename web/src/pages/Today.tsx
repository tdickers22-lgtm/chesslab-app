import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useArrivals } from '../components/NetStatus';
import RatedOnlyNote from '../components/RatedOnlyNote';
import { FOCUS_REFRESH_MS, getToday, pollMs, type TodayPayload } from '../lib/todayApi';
import { Button } from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { Page, usePageBar } from '../ui/Page';
import { Row, Rows } from '../ui/Row';
import Spinner from '../ui/Spinner';
import NextCard from './today/NextCard';
import Plan from './today/Plan';
import Starting, { isStarting } from './today/Starting';
import { usePlayer } from '../lib/player';
import './today.css';

const longDate = (iso: string): string => {
  const t = Date.parse(`${iso}T00:00:00`);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : iso;
};

export default function Today() {
  const player = usePlayer();
  const [data, setData] = useState<TodayPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const lastLoad = useRef(0);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(() => {
    lastLoad.current = Date.now();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    getToday(controller.signal)
      .then((d) => { if (!controller.signal.aborted) { setData(d); setFailed(false); } })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
  }, []);
  useEffect(() => { load(); return () => request.current?.abort(); }, [load]);

  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastLoad.current >= FOCUS_REFRESH_MS) load();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [load]);

  const every = pollMs(data?.next);
  useEffect(() => {
    if (!every) return;
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, every);
    return () => window.clearInterval(t);
  }, [every, load]);

  useArrivals(load);

  usePageBar(null, data ? longDate(data.date) : null);

  if (!data) {
    return (
      <Page>
        {failed ? <EmptyState title="Today could not be loaded" action={<Button onClick={load}>Try again</Button>} /> : <Spinner label="Loading today" />}
      </Page>
    );
  }
  return (
    <Page>
      {isStarting(player) && <Starting player={player!} onMore={load} />}
      {!(isStarting(player) && data.next.kind === 'idle') && <NextCard next={data.next} />}

      <div className={`today-cols${data.plan ? ' planned' : ''}`}>
        <section aria-labelledby="today-then">
          <h2 id="today-then">Then</h2>
          <Rows>
            {data.secondary.map((s) => <Row key={s.kind} to={s.to} name={s.title} note={s.detail} count={s.time} />)}
          </Rows>
        </section>
        <div>
          <Plan plan={data.plan} onChange={setData} />
          {data.lesson && <section aria-labelledby="today-continue">
            <h2 id="today-continue">Continue</h2>
            <Rows><Row to={data.lesson.to} name={data.lesson.title} note={data.lesson.detail} /></Rows>
          </section>}
        </div>
      </div>
      <h2>Your week</h2>
      {data.ratings && <p><Link to="/progress">{data.ratings}</Link></p>}
      <p>{data.week.text}</p>
      <RatedOnlyNote />
      {data.syncLine && <p><Link to="/games">{data.syncLine}</Link></p>}
    </Page>
  );
}
