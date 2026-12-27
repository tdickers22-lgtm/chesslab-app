import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Mine, MineGame, MineSide, MyPlans } from '../../../../server/model/structures';
import type { Say } from '../../../../shared/lessonShape';
import { pawnsOf } from '../../../../shared/chess/pawnWalk';
import { match } from '../../../../shared/structures';
import type { CourseExercise } from '../../../../shared/types';
import Board from '../../components/Board';
import { api } from '../../lib/api';
import { stepKeyAction } from '../../lib/lessonSteps';
import { judgeMove } from '../../lib/reviewApi';
import { played } from '../../trainer/say';
import { Button, ButtonLink } from '../../ui/Button';
import { Row, Rows } from '../../ui/Row';
import Spinner from '../../ui/Spinner';
import LessonTask from './LessonTask';
import { behind } from './show';
import { slipReasons } from './slipReason';
import StepSplit, { LessonFrame } from './StepSplit';

export interface MinePosition { fen: string; best: string; played: string; game: string; ply: number; ts: number; opp: number | null }
export type MineAnswer = (Mine & {  plans?: { white: MyPlans; black: MyPlans } | null }) | { id: string; n: 0; of: number };

const asked = new Map<string, { at: number; answer: Promise<MineAnswer> }>();
export function useMine(courseId: string, lessonId: string, structure: string | null): { m: MineAnswer | null; bad: boolean; again: () => void } {
  const [m, setM] = useState<MineAnswer | null>(null), [bad, setBad] = useState(false), [n, setN] = useState(0);
  useEffect(() => {
    if (!structure) return;
    let on = true;
    const url = `/courses/${courseId}/mine?structure=${structure}&lesson=${encodeURIComponent(lessonId)}`, had = asked.get(url);
    const q = had && Date.now() - had.at < 300_000 ? had : { at: Date.now(), answer: api<MineAnswer>(url) };
    asked.set(url, q);
    setBad(false);
    q.answer.then((x) => { if (on) setM(x); }, () => { if (asked.get(url) === q) asked.delete(url); if (on) setBad(true); });
    return () => { on = false; };
  }, [courseId, lessonId, structure, n]);
  return { m, bad, again: useCallback(() => setN((x) => x + 1), []) };
}
const day = (ts: number) => new Date(ts * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const link = (g: { id: string; ply: number }) => `/games/${encodeURIComponent(g.id)}?ply=${g.ply}`;
const pct = (x: number) => `${Math.round(x * 100)}%`;

function Score({ s, whose }: { s: MineSide; whose: string }) {

  const d = Math.round((s.score - s.expected) * 100), chance = 100 * 0.75 / Math.sqrt(s.n);
  const versus = Math.abs(d) < 4 ? 'The ratings predict about the same.' : `The ratings predict ${pct(s.expected)}${Math.abs(d) < chance ? `. In ${s.n} games that can be chance.` : d > 0 ? ', so these pawns suit you.' : ', so here is something to win.'}`;
  return <p>{whose} {s.n} {s.n === 1 ? 'time' : 'times'}: you scored {pct(s.score)}. {s.n < 8 ? 'That is too few games to say more.' : versus}</p>;
}
const about = (g: MineGame) => `${day(g.ts)}, you had ${g.color === 'white' ? 'White' : 'Black'}${g.opp ? `, opponent ${g.opp}` : ''}`;

export function MineLine({ courseId, lessonId, structure }: { courseId: string; lessonId: string; structure: string }) {
  const { m } = useMine(courseId, lessonId, structure);
  return m?.n ? <p>These pawns stood in {m.n} of your last {m.of.toLocaleString('en-GB')} rated games. Your own games come at the end of the lesson.</p> : null;
}

function Slip({ slip, at, of, onNext, onBack }: { slip: MinePosition; at: number; of: number; onNext: () => void; onBack: () => void }) {
  const frame = useContext(LessonFrame), his = played(slip.fen, slip.played)?.san, [why, setWhy] = useState<Say[]>([]);
  useEffect(() => {
    const stop = new AbortController(), ask = (uci: string) => judgeMove(slip.fen, uci, { signal: stop.signal }).catch(() => null);
    void Promise.all([ask(slip.played), ask(slip.best)]).then(([was, best]) => {
      if (!stop.signal.aborted) setWhy(slipReasons(slip.fen, slip.played, slip.best, { was: was?.reply, best: best?.reply, before: was?.before, after: was?.after }));
    });
    return () => stop.abort();
  }, [slip]);
  const ex = useMemo((): CourseExercise => ({ fen: slip.fen, solution: [slip.best], prompt: his ? `You played ${his} here. What is better?` : 'You went wrong here. What is better?', source: 'mistake' }), [slip, his]);

  const next = useRef(onNext); next.current = onNext;
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (!behind() && stepKeyAction({ key: e.key, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, target: e.target as HTMLElement | null }, 'mine') === 'next') { e.preventDefault(); next.current(); } };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);
  return (

    <LessonFrame.Provider value={{ ...frame, onNext, onBack }}>
      <LessonTask tried kicker={`From your games, ${at} of ${of}`} ex={ex} why={why}
        source={<Rows><Row to={link({ id: slip.game, ply: slip.ply })} name="Open this game" note={`${day(slip.ts)}${slip.opp ? `, opponent ${slip.opp}` : ''}`} /></Rows>} />
    </LessonFrame.Provider>
  );
}

export default function MineStep({ courseId, lessonId, structure, fallback }: { courseId: string; lessonId: string; structure: string; fallback: { fen: string; side: 'white' | 'black' } | null }) {
  const { m, bad, again } = useMine(courseId, lessonId, structure), [at, setAt] = useState<number | null>(null), [seen, setSeen] = useState<MineGame | null>(null);
  const slips = m && 'slips' in m ? m.slips : [], slip = at === null ? null : slips[at];
  if (slip) return <Slip key={slip.fen} slip={slip} at={at! + 1} of={slips.length} onNext={() => setAt(at! + 1 < slips.length ? at! + 1 : null)} onBack={() => setAt(null)} />;
  const games = m && 'slips' in m ? [m.win && { name: 'Your best win with these pawns', g: m.win }, m.loss && { name: 'Your last loss with them', g: m.loss }].filter((x) => !!x) : [];

  const same = !fallback || match(structure, pawnsOf(fallback.fen)) === fallback.side, sides: Array<[MineSide | null, string]> = m && 'slips' in m
    ? [[same ? m.own : m.other, 'You had the side of this lesson'], [same ? m.other : m.own, 'You had the other side']] : [];

  const now = seen ?? games[0]?.g, look = now?.fen ? { fen: now.fen, side: now.color } : fallback;
  return (
    <StepSplit look={look ?? undefined} board={look && <Board fen={look.fen} orientation={look.side} />}>
      <h2 className="sh-title">In your own games</h2>
      {!m && !bad && <Spinner label="Looking through your games" />}
      {bad && <><p>Your games could not be read just now.</p><div><Button variant="plain" onClick={again}>Try again</Button></div></>}
      {m && !m.n && <p>{m.of ? `These pawns did not come up in your last ${m.of} rated games.` : 'There are no rated games here yet. This page fills when you have played some.'}</p>}
      {m && 'slips' in m && <>
        <p>These pawns stood in {m.n} of your last {m.of.toLocaleString('en-GB')} rated rapid and blitz games.</p>
        {sides.map(([s, whose]) => s && <Score key={whose} s={s} whose={whose} />)}
        <div className="sh-says">
          {games.map(({ name, g }) => (
            <div key={g.id} className="sh-game">
              <button type="button" className={`sh-say sh-plan${g === now ? ' on' : ''}`} aria-pressed={g === now} onClick={() => setSeen(g)}>
                <strong>{name}</strong><i aria-hidden="true">{g === now ? 'On the board' : 'Show'}</i>
                <small>{about(g)}</small>
              </button>
              {g === now && <ButtonLink variant="plain" size="sm" to={link(g)}>Open this game</ButtonLink>}
            </div>
          ))}
        </div>
        {slips.length > 0 && <div><Button onClick={() => setAt(0)}>Solve {slips.length === 1 ? 'the position' : `${slips.length} positions`} you got wrong</Button></div>}
      </>}
    </StepSplit>
  );
}
