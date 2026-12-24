import { useCallback, useEffect, useRef, useState } from 'react';
import Shell from './Shell';
import SquareBoard from './SquareBoard';
import { Button } from '../../ui/Button';
import { Field, Switch } from '../../ui/Controls';
import { isDarkSquare, playBad, playGood, randomSquare, speak, speechAvailable, stopSpeaking } from './common';
import type { DrillProps } from './common';

const NEEDED = 12;
const AUDIO_KEY = 'vision_colors_audio';

export default function Colors({ state, maxLevel, report, moved, onBack }: DrillProps) {
  const [phase, setPhase] = useState<'idle' | 'run' | 'done'>('idle');
  const [square, setSquare] = useState('d4');
  const [streak, setStreak] = useState(0);
  const [asked, setAsked] = useState(0);
  const [endInfo, setEndInfo] = useState<{ square: string; timedOut: boolean } | null>(null);
  const [audioOnly, setAudioOnly] = useState<boolean>(() => {
    const saved = localStorage.getItem(AUDIO_KEY);
    return saved !== null ? saved === '1' : state.level >= 6 && speechAvailable();
  });
  const runningRef = useRef(false);

  const startBudget = Math.max(2000, 4600 - 300 * (state.level - 1));
  const budgetFor = (n: number) => Math.max(1100, startBudget - 90 * n);
  const [budget, setBudget] = useState(startBudget);

  useEffect(() => () => { runningRef.current = false; stopSpeaking(); }, []);

  const ask = useCallback((n: number) => {
    const sq = randomSquare();
    setSquare(sq);
    setBudget(budgetFor(n));
    setAsked((a) => a + 1);
    if (audioOnly) { stopSpeaking(); void speak(sq, 1.1); }

  }, [audioOnly, startBudget]);

  const start = () => {
    setStreak(0);
    setEndInfo(null);
    runningRef.current = true;
    setPhase('run');
    ask(0);
  };

  const finish = useCallback((timedOut: boolean) => {
    if (!runningRef.current) return;
    runningRef.current = false;
    playBad();
    setEndInfo({ square, timedOut });
    setPhase('done');
    void report(streak >= NEEDED, { score: streak });
  }, [square, streak, report]);

  const answer = useCallback((c: 'light' | 'dark') => {
    if (phase !== 'run' || !runningRef.current) return;
    const truth = isDarkSquare(square) ? 'dark' : 'light';
    if (c === truth) {
      playGood();
      setStreak((s) => s + 1);
      ask(streak + 1);
    } else {
      finish(false);
    }
  }, [phase, square, streak, ask, finish]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (phase === 'run') {
        if (e.key === 'l' || e.key === 'L') answer('light');
        if (e.key === 'd' || e.key === 'D') answer('dark');
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        start();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);

  }, [phase, answer]);

  return (
    <Shell
      id="colors" title="Square colours"
      explainer="Light or dark? Answer before the bar is empty. It gets faster. 12 in a row is a pass."
      state={state} maxLevel={maxLevel} moved={moved}
      bestLabel={`${state.best} in a row`}
      onBack={onBack}
      board={phase === 'done' && endInfo
        ? <SquareBoard marks={{ [endInfo.square]: 'focus' }} coords />
        : <div className="vblank" aria-hidden="true">{phase === 'run' && !audioOnly ? square : ''}</div>}
      actions={phase === 'run'
        ? <><Button variant="plain" className="grow" onClick={() => answer('light')}>Light</Button><Button variant="plain" className="grow" onClick={() => answer('dark')}>Dark</Button></>
        : <><Button variant="quiet" onClick={onBack}>All drills</Button><Button className="end" onClick={start}>{phase === 'done' ? 'Go again' : 'Start'}</Button></>}
    >
      {phase === 'run' ? (
        <>
          <p className="ui-prompt">{audioOnly ? 'Listen. Light or dark?' : 'Light or dark?'}</p>
          <div className="vtimebar">
            <div key={asked} className="vtimebar-fill vtimebar-anim" style={{ animationDuration: `${budget}ms` }} onAnimationEnd={() => finish(true)} />
          </div>
          <p className="kv ui-lead"><span>In a row <b>{streak}</b></span></p>
          <p className="keys ui-muted">L light, D dark</p>
        </>
      ) : (
        <>
          {phase === 'done' && endInfo && (
            <>
              <p className="ui-prompt">{endInfo.timedOut ? 'Out of time' : 'No'}, {endInfo.square} is {isDarkSquare(endInfo.square) ? 'dark' : 'light'}.</p>
              <p>{streak} in a row{streak >= state.best && streak > 0 ? ', your best' : ''}.</p>
            </>
          )}
          {speechAvailable() && (
            <Field label="Only say the square">
              <Switch label="Only say the square" on={audioOnly} onChange={(v) => { setAudioOnly(v); localStorage.setItem(AUDIO_KEY, v ? '1' : '0'); }} />
            </Field>
          )}
          <p className="ui-muted">Turn the letter into a number, a is 1 and h is 8. Both odd or both even is dark, like a1 and d4. One of each is light, like h1 and e4.</p>
        </>
      )}
    </Shell>
  );
}
