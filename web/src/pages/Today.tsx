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
      <h2>Then</h2>
      <Rows>
        {data.secondary.map((s) => <Row key={s.kind} to={s.to} name={s.kind === 'lesson' ? `Go on with ${s.title}` : s.title} note={s.detail} />)}
      </Rows>
      <h2>Your week</h2>
      <p>{data.week.text}</p>
      <RatedOnlyNote />
      {data.syncLine && <p><Link to="/games">{data.syncLine}</Link></p>}
    </Page>
  );
}
