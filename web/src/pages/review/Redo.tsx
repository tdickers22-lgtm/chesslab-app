import type { ReactNode } from 'react';
import { moveName } from '../../lib/settings';
import type { KeyMoment, MoveClass } from '../../lib/reviewApi';
import type { RedoRound } from '../../lib/useRedo';
import { isAgain, markOf, neededHelp, redoAt, redoSummary, type Redo as State, type RedoMark } from '../../lib/redo';
import { momentWhy, numberedSans, refusedText } from '../../lib/reviewRules';
import Spinner from '../../ui/Spinner';
import { Button } from '../../ui/Button';
import { ToMove } from '../../ui/StepBar';
import { LabelMark } from '../../ui/Verdict';
import './review.css';

const pct = (x: number) => `${Math.round(x * 100)}%`;
const side = (m: KeyMoment) => (m.fenBefore.split(' ')[1] === 'b' ? 'black' : 'white');
const named = (m: KeyMoment, san: string) => moveName(`${m.moveNo}${side(m) === 'black' ? '...' : '.'}${san}`);

const MARK_TEXT: Record<RedoMark, string> = { first: 'First try', later: 'Found after a wrong move', shown: 'Shown', open: '' };
const GRADE_TEXT = { best: 'The best move.', equal: 'As good as the best move.', good: 'Good. The best move is a little stronger.' } as const;

function Steps({ state }: { state: State }) {
  const { at, of } = redoAt(state);
  return (
    <div className="redo-steps" role="img" aria-label={state.stage === 'done' ? `All ${of} done` : `Move ${at} of ${of}`}>
      {state.all.map((p, i) => <span key={p} className={`${markOf(state.by[p])}${state.stage !== 'done' && i === at - 1 ? ' on' : ''}`} />)}
    </div>
  );
}

export default function Redo({ round, labelOf, drills, onGo }: {
  round: RedoRound;
  labelOf: (ply: number) => MoveClass | null;

  drills: boolean;

  onGo: (ply: number) => void;
}) {
  const s = round.state;
  if (!s) return null;
  if (s.stage === 'done') {
    const help = neededHelp(s).length;
    return (
      <div className="redo" data-stage="done">
        {!s.single && <Steps state={s} />}
        <h2>{redoSummary(s)}</h2>
        <ul className="redo-list">
          {s.all.map((p) => {
            const m = round.momentOf(p), x = s.by[p];
            return m && x?.san ? (
              <li key={p}>
                <button type="button" onClick={() => onGo(p)}>
                  <span className="redo-old">{named(m, m.san)}</span>
                  <span className="redo-new">{moveName(x.san)}</span>
                  <span className={`redo-mark ${markOf(x)}`}>{MARK_TEXT[markOf(x)]}</span>
                </button>
              </li>
            ) : null;
          })}
        </ul>
        {help > 0 && drills && <p className="ui-muted">{help === 1 ? 'The one you were shown comes' : 'The ones you were shown come'} back as {help === 1 ? 'a drill' : 'drills'} tomorrow.</p>}
      </div>
    );
  }
  const m = round.moment;
  if (!m) return null;
  const { at, of } = redoAt(s);
  const label = labelOf(m.ply), r = s.refused, x = s.by[m.ply];
  const why = moveName(momentWhy(m));
  const line = round.best && s.stage === 'right' ? round.best : null;
  return (
    <div className="redo" data-stage={s.stage} data-ply={m.ply}>
      {!s.single && <Steps state={s} />}
      <p className="redo-count">{isAgain(s) ? 'Once more, from memory' : s.single ? 'Retry' : `Move ${at} of ${of}`}</p>
      <h2>You played {named(m, m.san)}{label && <LabelMark label={label} />}</h2>
      {s.stage !== 'right' && s.stage !== 'wrong' && <p>{why}{why && ' '}Your chances went from {pct(m.esBefore)} to {pct(m.esAfter)}.</p>}

      <div className="redo-now" role="status">
        {s.stage === 'ask' && <>
          {s.noEngine && <p>The engine did not answer. Play it again.</p>}
          <p className="redo-do">Play a better move.</p>
          <ToMove side={side(m)} />
        </>}
        {s.stage === 'shown' && (round.best
          ? <><p className="redo-do">{named(m, round.best.san)} was the move. Play it.</p>{!s.single && !isAgain(s) && <p className="ui-muted">It comes back once at the end.</p>}</>
          : <Spinner label="Looking for the best move" />)}
        {s.stage === 'checking' && <Spinner label={`Checking ${moveName(s.tried?.san ?? '')}`} />}
        {s.stage === 'wrong' && r && <>
          <p className="redo-do bad">{moveName(refusedText(r.san, r.fen, r.reply?.sans[0] ?? null, r.idea))}</p>
          {r.reply && r.reply.sans.length > 1 && <p className="mono">{moveName(r.reply.line)}</p>}
          {r.esBest !== null && r.esTry !== null && <p>Your chances: {pct(r.esBest)} with the best move, {pct(r.esTry)} after this one.</p>}
        </>}
        {s.stage === 'right' && x?.grade && <>
          <p className="redo-do good">{moveName(x.san ?? '')}. {GRADE_TEXT[x.grade]}</p>
          {line && (x.san === line.san
            ? line.line.length > 1 && <p>What follows: <span className="mono">{moveName(numberedSans(m.fenBefore, line.line))}</span></p>
            : <p>First choice of the engine: <span className="mono">{moveName(numberedSans(m.fenBefore, line.line.length ? line.line : [line.san]))}</span></p>)}
        </>}
      </div>
    </div>
  );
}

export function RedoButtons({ round, onLeave, onAsk, onLook, last }: {
  round: RedoRound;
  onLeave: () => void;
  onAsk: () => void;

  onLook: () => void;

  last: ReactNode;
}) {
  const s = round.state;
  if (!s) return null;
  if (s.stage === 'done') return <><Button variant="plain" data-act="leave" onClick={onLeave}>See the game</Button>{last}</>;
  return (
    <>
      <Button variant="quiet" data-act="leave" onClick={onLeave}>Leave</Button>
      {(s.stage === 'ask' || s.stage === 'wrong') && <Button variant="plain" className={s.stage === 'ask' ? 'phone-end' : undefined} data-act="show" onClick={round.show}>Show me</Button>}
      {s.stage === 'right' && <><Button variant="plain" data-act="ask" onClick={onAsk}>Ask why</Button><Button variant="plain" data-act="look" onClick={onLook}>Analyse</Button></>}
      {s.stage === 'wrong' && <Button className="phone-end" data-act="again" onClick={round.again}>Try again</Button>}
      {s.stage === 'right' && <Button className="phone-end" data-act="next" onClick={s.single ? onLeave : round.next}>{s.queue.length > 1 || (s.by[s.queue[0]]?.shown && !s.single && !isAgain(s)) ? 'Next' : 'Done'}</Button>}
    </>
  );
}
