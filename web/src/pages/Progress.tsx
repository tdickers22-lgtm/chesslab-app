import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PROGRESS_OLD, PROGRESS_SECTIONS } from '../../../shared/routes';
import RatingSection from './progress/RatingSection';
import PointsSection from './progress/PointsSection';
import TimeSection from './progress/TimeSection';
import StudySection from './progress/StudySection';
import AskSection from './progress/AskSection';
import ActivityCalendar from './progress/ActivityCalendar';
import RatedOnlyNote from '../components/RatedOnlyNote';
import { RATINGS_PATH } from '../ratings/SectionRating';
import { ButtonLink } from '../ui/Button';
import { BarActions, Page } from '../ui/Page';
import './progress.css';

type SectionId = 'rating' | 'points' | 'time' | 'study' | 'ask';

const SUBS: Record<SectionId, string> = {
  rating: 'Rapid and blitz are chess.com\'s own numbers. Puzzles and endgames are rated here.',
  points: 'What costs you points in your rated games, and if it gets better.',
  time: 'How you use the clock in rapid and blitz.',
  study: 'How long, when and on which days you train here.',
  ask: 'Questions about your own numbers.',
};

const BODY: Record<SectionId, () => ReactNode> = {
  rating: () => <RatingSection />,
  points: () => <PointsSection />,
  time: () => <TimeSection />,
  study: () => <><StudySection /><ActivityCalendar /></>,
  ask: () => <AskSection />,
};

const domId = (id: string) => `progress-${id}`;
const isSection = (s: string | null): s is SectionId => !!s && PROGRESS_SECTIONS.some((p) => p.id === s);

function LazySection({ id, label, force, children }: { id: SectionId; label: string; force: boolean; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [near, setNear] = useState(force);
  useEffect(() => { if (force) setNear(true); }, [force]);
  useEffect(() => {
    if (near) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setNear(true); }, { rootMargin: '400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return (
    <section id={domId(id)} ref={ref} className={`pg-section pg-section-${id}${near ? '' : ' pending'}`} aria-labelledby={`${domId(id)}-h`}>
      <header className="pg-section-head">
        <h2 id={`${domId(id)}-h`} className="pg-section-title">{label}</h2>
        <p className="pg-section-sub">{SUBS[id]}</p>
      </header>
      {near ? children : null}
    </section>
  );
}

export default function Progress() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('s');
  const named = raw ? PROGRESS_OLD[raw] ?? raw : null;
  const target: SectionId | null = isSection(named) ? named : null;
  const pageRef = useRef<HTMLDivElement>(null);

  const [repeat, setRepeat] = useState(0);
  useEffect(() => {
    if (!target) return;
    const el = document.getElementById(domId(target));
    const page = pageRef.current;
    if (!el || !page) return;
    let held = true;
    const place = () => { if (held) el.scrollIntoView({ block: 'start' }); };
    place();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
    ro?.observe(page);
    const opts = { passive: true } as const;
    window.addEventListener('wheel', release, opts);
    window.addEventListener('touchstart', release, opts);
    window.addEventListener('keydown', release);
    const stop = window.setTimeout(release, 8000);
    function release() {
      held = false;
      ro?.disconnect();
      window.clearTimeout(stop);
      window.removeEventListener('wheel', release);
      window.removeEventListener('touchstart', release);
      window.removeEventListener('keydown', release);
    }
    return release;
  }, [target, repeat]);

  return (
    <Page wide className="progress-page">
      <BarActions><ButtonLink variant="quiet" size="sm" to={RATINGS_PATH}>All ratings</ButtonLink></BarActions>
      <div ref={pageRef}>
        <nav className="ui-tabs pg-jump" aria-label="On this page">
          {PROGRESS_SECTIONS.map((s) => (
            <Link key={s.id} to={`?s=${s.id}`} replace className={`ui-tab${target === s.id ? ' active' : ''}`} aria-current={target === s.id || undefined}
              onClick={() => { if (target === s.id) setRepeat((v) => v + 1); }}>
              {s.label}
            </Link>
          ))}
        </nav>
        <RatedOnlyNote />
        {PROGRESS_SECTIONS.map((s) => {
          const id = s.id as SectionId;
          return <LazySection key={id} id={id} label={s.label} force={target === id || (id === 'rating' && target === null)}>{BODY[id]()}</LazySection>;
        })}
      </div>
    </Page>
  );
}
