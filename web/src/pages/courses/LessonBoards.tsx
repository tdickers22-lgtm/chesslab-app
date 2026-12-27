import { bottomSide, moveName } from '../../lib/settings';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Chess } from 'chess.js';
import { exerciseCoachTarget } from '../../lib/lessonCoach';
import { api } from '../../lib/api';
import { guessAt, startGuess, stepTo } from '../../lib/guessScore';
import { lineMovesVisible, type ExerciseOutcome } from '../../lib/lessonSteps';
import Board from '../../components/Board';
import PlayoutBoard from '../../components/PlayoutBoard';
import type { CourseExercise, CourseGame } from '../../../../shared/types';
import Markdown from './Markdown';
import { Button } from '../../ui/Button';
import { StepBar } from '../../ui/StepBar';
import LessonTask from './LessonTask';
import StepSplit, { LessonCoach } from './StepSplit';

export type { ExerciseOutcome };

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  const tag = (el?.tagName ?? '').toUpperCase();
  return !!el && (el.isContentEditable || tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && !['checkbox', 'radio', 'button'].includes((el as HTMLInputElement).type)));
};

function useMoveKeys(on: { back: () => void; forward: () => void; first?: () => void; last?: () => void }) {
  const ref = useRef(on);
  ref.current = on;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || typing(e.target)) return;
      const f = e.key === 'ArrowLeft' ? ref.current.back : e.key === 'ArrowRight' ? ref.current.forward
        : e.key === 'Home' ? ref.current.first : e.key === 'End' ? ref.current.last : undefined;
      if (!f) return;
      e.preventDefault();
      f();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function GameViewer({ game, children }: { game: CourseGame; children?: ReactNode }) {
  const frames = useMemo(() => {
    const c = new Chess();
    const out: { fen: string; san: string | null; last?: [string, string] }[] = [{ fen: c.fen(), san: null }];
    for (const san of game.san) {
      try {
        const m = c.move(san);
        out.push({ fen: c.fen(), san, last: [m.from, m.to] });
      } catch { break; }
    }
    return out;
  }, [game]);

  const notes = useMemo(() => new Map((game.annotations ?? []).map((a) => [a.ply, a])), [game]);
  const notePlies = useMemo(() => [...notes.keys()].sort((a, b) => a - b), [notes]);

  const [i, setI] = useState(0);
  const [flip, setFlip] = useState(false);
  const [variation, setVariation] = useState<{ fens: string[]; sans: string[]; at: number } | null>(null);
  const moveListRef = useRef<HTMLDivElement>(null);

  const [guess, setGuess] = useState(false);
  const [score, setScore] = useState(() => startGuess(0));
  const [feedback, setFeedback] = useState<'' | 'right' | 'wrong'>('');

  const cur = frames[Math.min(i, frames.length - 1)];
  const note = notes.get(i);
  const orientation = (game.orientation === 'black' ? 'black' : 'white') as 'white' | 'black';
  const view = flip ? (orientation === 'white' ? 'black' : 'white') : orientation;

  const go = useCallback((n: number) => {
    const to = Math.max(0, Math.min(frames.length - 1, n));
    setVariation(null);
    setI(to);
    if (guess) setScore((s) => stepTo(s, to));
  }, [frames.length, guess]);
  const back = () => (variation && variation.at > 0 ? setVariation({ ...variation, at: variation.at - 1 }) : go(i - 1));
  const forward = () => (variation && variation.at < variation.fens.length - 1 ? setVariation({ ...variation, at: variation.at + 1 }) : go(i + 1));
  useMoveKeys({ back, forward, first: () => go(0), last: () => go(frames.length - 1) });

  useEffect(() => {
    const list = moveListRef.current;
    const el = list?.querySelector<HTMLElement>('[data-cur="1"]');
    if (!list || !el) return;
    const top = el.offsetTop - list.offsetTop;
    if (top < list.scrollTop || top + el.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = Math.max(0, top - list.clientHeight / 2);
  }, [i]);

  const prevNote = notePlies.filter((p) => p < i).pop();
  const nextNote = notePlies.find((p) => p > i);

  const showVariation = () => {
    if (!note?.variation?.length) return;
    const c = new Chess(frames[i - 1]?.fen ?? frames[0].fen);
    const fens: string[] = [], sans: string[] = [];
    for (const s of note.variation) {
      try { const m = c.move(s); fens.push(c.fen()); sans.push(m.san); } catch { break; }
    }
    if (fens.length) setVariation({ fens, sans, at: 0 });
  };

  const shownFen = variation ? variation.fens[variation.at] : cur.fen;
  const shownLast = variation ? undefined : cur.last;

  const onGuess = (from: string, to: string, promotion?: string) => {
    if (i >= frames.length - 1) return;
    const want = frames[i + 1];
    const c = new Chess(cur.fen);
    let m;
    try { m = c.move({ from, to, promotion: (promotion ?? 'q') as never }); } catch { return; }
    const hit = m.san === want.san;
    setScore((s) => guessAt(s, i, hit));
    setFeedback(hit ? 'right' : 'wrong');
    setTimeout(() => setFeedback(''), hit ? 700 : 1400);
    if (hit) setI(i + 1);
  };
  const guessable = guess && !variation && i < frames.length - 1;
  const guessColor = (cur.fen.split(' ')[1] === 'b' ? 'black' : 'white') as 'white' | 'black';
  const date = (game.date ?? '').replace(/\.\?\?/g, '');

  return (
    <StepSplit
      board={<Board fen={shownFen} orientation={view} lastMove={shownLast}
        movableColor={guessable ? guessColor : 'none'} onMove={guessable ? onGuess : undefined} />}
      controls={
        <>
          <StepBar onFlip={() => setFlip(!flip)} nav={{
            canBack: i > 0 || !!variation, canNext: i < frames.length - 1 || (!!variation && variation.at < variation.fens.length - 1),
            go: (to) => (to === 'first' ? go(0) : to === 'back' ? back() : to === 'next' ? forward() : go(frames.length - 1)),
          }} />
          <span className="gv-ply">{i === 0 ? 'Start' : `${Math.ceil(i / 2)}${i % 2 ? '.' : '...'} ${frames[i].san}`}</span>
        </>
      }>
      <div className="ls-kicker">Master game</div>
      <div className="gv-head">
        <div><strong>{game.white}</strong> vs <strong>{game.black}</strong><span className="gv-result">{game.result}</span></div>
        <div className="gv-meta">
          {[game.event, game.site, date].filter(Boolean).join(', ')}{game.eco ? `, ${game.eco}` : ''}
        </div>
        {game.headline && <div className="gv-headline">{game.headline}</div>}
      </div>
      <div className="gv-guess">
        <label>
          <input type="checkbox" checked={guess}
            onChange={(e) => { setGuess(e.target.checked); setScore(startGuess(i)); setFeedback(''); }} />
          Guess the move
        </label>
        {guess && score.tried > 0 && <span className="sub">{score.hit} of {score.tried} found</span>}
        {feedback === 'right' && <span className="feedback-good">Right</span>}
        {feedback === 'wrong' && <span className="feedback-bad">Not what was played</span>}
        {guess && <Button variant="plain" size="sm" disabled={i >= frames.length - 1} onClick={() => go(i + 1)}>Show it</Button>}
      </div>
      <div className="gv-moves" ref={moveListRef}>
        {frames.slice(1).map((f, k) => {
          const ply = k + 1;
          return (
            <span key={ply} data-cur={ply === i ? '1' : undefined}
              className={`gv-move${ply === i ? ' cur' : ''}${notes.has(ply) ? ' noted' : ''}`}
              onClick={() => go(ply)}>
              {ply % 2 === 1 && <span className="gv-num">{(ply + 1) / 2}.</span>}
              {f.san}
            </span>
          );
        })}
      </div>
      {variation ? (
        <div className="gv-note gv-var">
          <div className="gv-note-label">Alternative line</div>
          <p>{variation.sans.join(' ')}</p>
          <Button variant="plain" size="sm" onClick={() => setVariation(null)}>Back to the game</Button>
        </div>
      ) : note ? (
        <div className="gv-note">
          <div className="gv-note-label">{Math.ceil(i / 2)}{i % 2 ? '.' : '...'} {frames[i].san}</div>
          <p>{note.text}</p>
          {note.variation?.length ? <Button variant="plain" size="sm" onClick={showVariation}>Show {note.variation.slice(0, 2).join(' ')}</Button> : null}
        </div>
      ) : notePlies.length ? (
        <p className="gv-hint">{notePlies.length} {notePlies.length === 1 ? 'note' : 'notes'} on the moves.</p>
      ) : null}
      {notePlies.length > 0 && (
        <div className="gv-jump">
          <Button variant="plain" size="sm" disabled={prevNote === undefined} onClick={() => go(prevNote!)}>Previous note</Button>
          <Button variant="plain" size="sm" disabled={nextNote === undefined} onClick={() => go(nextNote!)}>Next note</Button>
        </div>
      )}
      {children}
    </StepSplit>
  );
}

export function LineViewer({ fen, sans, md, children }: { fen: string; sans: string[]; md?: string | null; children?: ReactNode }) {
  const frames = useMemo(() => {
    const chess = new Chess(fen || undefined);
    const out: { fen: string; san: string | null; last?: [string, string] }[] = [{ fen: chess.fen(), san: null }];
    for (const san of sans) {
      try {
        const m = chess.move(san);
        out.push({ fen: chess.fen(), san, last: [m.from, m.to] });
      } catch { break; }
    }
    return out;
  }, [fen, sans]);
  const [i, setFrame] = useState(0);
  const [reached, setReached] = useState(0);
  const setI = (n: number) => { setFrame(n); setReached((r) => Math.max(r, n)); };
  const cur = frames[Math.min(i, frames.length - 1)];
  const blackStarts = (fen || '').split(' ')[1] === 'b';
  const [flip, setFlip] = useState(false);
  const orientation = blackStarts !== flip ? 'black' : 'white';
  const startNo = fen ? parseInt(fen.split(' ')[5] || '1', 10) || 1 : 1;

  const numLabel = (k: number) => (blackStarts
    ? (k === 0 ? `${startNo}...` : k % 2 === 1 ? `${startNo + (k + 1) / 2}.` : '')
    : (k % 2 === 0 ? `${startNo + k / 2}.` : ''));
  const back = () => setI(Math.max(0, i - 1));
  const forward = () => setI(Math.min(frames.length - 1, i + 1));
  useMoveKeys({ back, forward, first: () => setI(0), last: () => setI(frames.length - 1) });
  return (
    <StepSplit
      board={<Board fen={cur.fen} lastMove={cur.last} orientation={orientation} />}
      controls={
        <StepBar at={i} end={frames.length - 1} onGo={setI} onFlip={() => setFlip(!flip)} />
      }>
      <div className="ls-kicker">Line</div>
      {md && <Markdown md={md} className="ls-text" />}
      {lineMovesVisible(reached) ? (
        <div className="ls-line-moves">
          {frames.slice(1).map((f, k) => (
            <button type="button" key={k} onClick={() => setI(k + 1)} className={`ls-line-move mono${i === k + 1 ? ' cur' : ''}`}>
              {numLabel(k)}{f.san}
            </button>
          ))}
        </div>
      ) : frames.length > 1 && (
        <p className="ls-note ls-line-hidden">The moves show once you play the first one.</p>
      )}
      {children}
    </StepSplit>
  );
}

export function StudyDiagram({ fen, md, children }: { fen: string; md?: string | null; children?: ReactNode }) {
  const [asking, setAsking] = useState(false);
  return (
    <StepSplit board={<Board fen={fen} orientation={fen.includes(' b ') ? 'black' : 'white'} />}>
      <div className="ls-kicker">Position</div>
      {md && <Markdown md={md} className="ls-text" />}
      <div className="ls-actions"><Button variant="plain" size="sm" onClick={() => setAsking(!asking)}>{asking ? 'Close the Coach' : 'Ask about this position'}</Button></div>
      {asking && <LessonCoach fen={fen} />}
      {children}
    </StepSplit>
  );
}

function uciApply(fen: string, uci: string): { fen: string; san: string } | null {
  try {
    const chess = new Chess(fen);
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
    return { fen: chess.fen(), san: m.san };
  } catch { return null; }
}
export { uciApply };

export interface ExerciseProps {
  ex: CourseExercise;
  index: number;
  of: number;
  courseId: string;

  lessonId?: string;

  intro?: string | null;

  tried?: boolean;

  onOutcome?: (o: ExerciseOutcome) => void;
  children?: ReactNode;
}

export function ExercisePlayer(props: ExerciseProps) {
  if (props.ex.kind === 'playout') {
    return (
      <PlayoutBoard initialFen={props.ex.fen} goal={props.ex.playoutGoal ?? 'draw'} prompt={props.ex.prompt} target={props.ex.playoutTarget} onMoved={() => props.onOutcome?.('tried')}
        onDone={(won) => props.onOutcome?.(won ? 'solved' : 'tried')}
        kicker={`Practice ${props.index + 1} of ${props.of}`} intro={props.intro}>
        {props.children}
      </PlayoutBoard>
    );
  }
  if (props.ex.drill !== 'line' && props.ex.solution.length < 3) {
    const { ex, index, of, courseId, lessonId, intro, tried, onOutcome, children } = props;
    return <LessonTask ex={ex} kicker={`${ex.why ? 'Your turn' : 'Practice'} ${index + 1} of ${of}`} from={{ courseId, lessonId }} intro={intro} tried={!!tried} onOutcome={onOutcome}>{children}</LessonTask>;
  }
  return <MoveExercisePlayer {...props} />;
}

function MoveExercisePlayer({ ex, index, of, courseId, lessonId, intro, onOutcome, children }: ExerciseProps) {
  const [fen, setFen] = useState(ex.fen);
  const [step, setStep] = useState(0);
  const [state, setState] = useState<'solving' | 'wrong' | 'done'>('solving');
  const [lastMove, setLastMove] = useState<[string, string] | undefined>();
  const [hint, setHint] = useState(0);
  const [asking, setAsking] = useState(false);

  const [also, setAlso] = useState<string | null>(null);

  const [moves, setMoves] = useState<string[]>([]);
  const userColor = ex.fen.includes(' w ') ? 'white' : 'black';
  const outcome = useRef(onOutcome);
  outcome.current = onOutcome;

  useEffect(() => { setFen(ex.fen); setStep(0); setState('solving'); setLastMove(undefined); setHint(0); setMoves([]); setAlso(null); }, [ex]);
  const coachTarget = useMemo(() => exerciseCoachTarget(ex.fen, moves, state === 'done'), [ex.fen, moves, state]);

  const solved = () => {
    setState('done');
    outcome.current?.('solved');

    api(`/courses/${courseId}/solved`, { json: { fen: ex.fen, solution: ex.solution, prompt: ex.prompt, lessonId } }).catch(() => {});
  };

  const onMove = async (from: string, to: string, promotion?: string) => {
    const played = from + to + (promotion ?? '');
    const expected = ex.solution[step];
    const applied = uciApply(fen, played);
    if (!applied) return;
    outcome.current?.('tried');
    setAlso(null);
    const last = step + 1 >= ex.solution.length;

    if (played !== expected && !ex.accept?.[Math.floor(step / 2)]?.includes(played)) {
      const c = new Chess(applied.fen);

      if (c.isCheckmate()) {
        setMoves((m) => [...m, played]);
        setFen(applied.fen);
        setLastMove([from, to]);
        setStep(ex.solution.length);
        solved();
        return;
      }
      let verdict: { equivalent: boolean };
      try {
        verdict = await api<{ equivalent: boolean }>(`/courses/${courseId}/answer`, { json: { fen: ex.fen, move: played, current: fen, ply: step, lessonId, line: ex.solution } });
      } catch { return; }
      if (!verdict.equivalent) {
        setState('wrong');
        setTimeout(() => setState('solving'), 1200);
        return;
      }
    }

    if (played !== expected) {
      if (last) { setMoves((m) => [...m, played]); setFen(applied.fen); setLastMove([from, to]); setStep(ex.solution.length); solved(); return; }
      const lessonMove = uciApply(fen, expected);
      if (!lessonMove) { setMoves((m) => [...m, played]); setFen(applied.fen); setLastMove([from, to]); setStep(ex.solution.length); solved(); return; }
      setAlso(`${applied.san} also works here. The line continues with ${lessonMove.san}.`);
    }

    const mine = played === expected ? applied : uciApply(fen, expected)!;
    setLastMove([expected.slice(0, 2), expected.slice(2, 4)]);
    let nextStep = step + 1;
    const playedNow = [expected];
    if (nextStep < ex.solution.length) {

      const replyUci = ex.solution[nextStep];
      const afterReply = uciApply(mine.fen, replyUci);
      if (afterReply) {
        setTimeout(() => {
          setFen(afterReply.fen);
          setLastMove([replyUci.slice(0, 2), replyUci.slice(2, 4)]);
        }, 450);
        nextStep++;
        playedNow.push(replyUci);
      } else {

        nextStep = ex.solution.length;
      }
    }
    setMoves((m) => [...m, ...playedNow]);
    setFen(mine.fen);
    setStep(nextStep);
    if (nextStep >= ex.solution.length) solved();
  };

  const moreHint = () => {
    const next = Math.min(2, hint + 1);
    setHint(next);
    if (next === 2) outcome.current?.('shown');
  };
  const want = ex.solution[step] ? uciApply(fen, ex.solution[step])?.san : null;
  const hintShapes = hint === 0 ? undefined
    : hint === 1 ? [{ orig: ex.solution[step]?.slice(0, 2) ?? 'a1', brush: 'blue' }]
    : [{ orig: ex.solution[step]?.slice(0, 2) ?? 'a1', dest: ex.solution[step]?.slice(2, 4), brush: 'green' }];

  return (
    <StepSplit board={<Board fen={fen} orientation={bottomSide(userColor)} lastMove={lastMove}
      movableColor={state === 'done' ? 'none' : userColor} onMove={onMove} shapes={hintShapes} />}>
      <div className="ls-kicker">Practice {index + 1} of {of}</div>
      <p className="ls-prompt">{ex.prompt}</p>
      {ex.fromGame && <p className="ls-note">From your own game.</p>}
      {intro && <p className="ls-note">{intro}</p>}
      <div className="ls-feedback" aria-live="polite">
        {state === 'wrong' && <p className="feedback-bad">Not that, try again.</p>}
        {hint === 2 && state === 'solving' && want && <p>The move of this line is {moveName(want)}. Play it to go on.</p>}
        {also && state !== 'wrong' && <p className="feedback-good">{also}</p>}
        {state === 'done' && <p className="feedback-good">Solved</p>}
      </div>
      {state === 'done' && ex.explanation && <Markdown md={ex.explanation} className="ls-text" />}
      <div className="ls-actions">
        {state !== 'done' && (
          hint < 2 && <Button variant="plain" size="sm" onClick={moreHint}>
            {hint === 0 ? 'Hint' : 'Show the move'}
          </Button>
        )}
        <Button variant="plain" size="sm" onClick={() => setAsking(!asking)}>{asking ? 'Close the Coach' : 'Ask about this position'}</Button>
      </div>
      {asking && <LessonCoach fen={coachTarget.fen} line={coachTarget.line} suggestions={coachTarget.suggestions} />}
      {children}
    </StepSplit>
  );
}
