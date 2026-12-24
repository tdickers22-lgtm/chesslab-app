import { useEffect, useRef, useState } from 'react';
import Shell from './Shell';
import SquareBoard from './SquareBoard';
import { Button } from '../../ui/Button';
import { Segmented } from '../../ui/Tabs';
import { playBad, playGood, randomSquare, useFlashes } from './common';
import type { DrillProps } from './common';
import { coordinatesTarget } from '../../../../shared/vision';

const SPRINT_MS = 30_000;
const sideName = (s: 'white' | 'black') => (s === 'white' ? 'White' : 'Black');

export default function Coordinates({ state, maxLevel, report, moved, onBack }: DrillProps) {
  const [phase, setPhase] = useState<'idle' | 'run' | 'done'>('idle');
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [targets, setTargets] = useState<string[]>(['e4', 'c6']);
  const [score, setScore] = useState(0);
  const [hits, setHits] = useState(0);
  const [clicks, setClicks] = useState(0);
  const [timeLeft, setTimeLeft] = useState(SPRINT_MS);
  const [newBest, setNewBest] = useState(false);
  const [marks, flash] = useFlashes();
  const scoreRef = useRef(0);
  const endRef = useRef(0);

  const askRef = useRef({ level: state.level, points: 0 });

  const bestFor = (o: 'white' | 'black') => state.extra[o] || 0;

  const start = () => {
    const first = randomSquare();
    setTargets([first, randomSquare([first])]);
    setScore(0); scoreRef.current = 0;
    setHits(0); setClicks(0); setNewBest(false);
    askRef.current = { level: state.level, points: coordinatesTarget(state.level, orientation) };
    endRef.current = Date.now() + SPRINT_MS;
    setTimeLeft(SPRINT_MS);
    setPhase('run');
  };

  useEffect(() => {
    if (phase !== 'run') return;
    const iv = window.setInterval(() => {
      const left = Math.max(0, endRef.current - Date.now());
      setTimeLeft(left);
      if (left <= 0) {
        window.clearInterval(iv);
        setPhase('done');
        const sc = scoreRef.current;
        if (sc > bestFor(orientation)) setNewBest(true);
        void report(sc >= askRef.current.points, { score: sc, bestKey: orientation, level: askRef.current.level });
      }
    }, 100);
    return () => window.clearInterval(iv);

  }, [phase]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === ' ' || e.key === 'Enter') && phase !== 'run') { e.preventDefault(); start(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);

  }, [phase]);

  const onSquare = (sq: string) => {
    if (phase !== 'run') return;
    setClicks((c) => c + 1);
    if (sq === targets[0]) {
      playGood();
      flash(sq, 'flash-good');
      setHits((h) => h + 1);
      setScore((s) => { scoreRef.current = s + 1; return s + 1; });
      setTargets(([, next]) => [next, randomSquare([next])]);
    } else {
      playBad();
      flash(sq, 'flash-bad', 380);
      setScore((s) => { const v = Math.max(0, s - 1); scoreRef.current = v; return v; });
    }
  };

  return (
    <Shell
      id="coordinates" title="Coordinates"
      explainer="A square is named, you click it. 30 seconds, a wrong click costs a point."
      state={state} maxLevel={maxLevel} moved={moved}
      bestLabel={`${bestFor('white')} as White, ${bestFor('black')} as Black`}
      onBack={onBack}
      board={<SquareBoard orientation={orientation} marks={marks} onSquare={onSquare} />}
      actions={(
        <>
          <Button variant="quiet" onClick={onBack}>All drills</Button>
          {phase !== 'run' && <Button className="end" onClick={start}>{phase === 'done' ? 'Go again' : 'Start'}</Button>}
        </>
      )}
    >
      {phase === 'run' ? (
        <>
          <p className="v-ask">{targets[0]} <span>{targets[1]}</span></p>
          <p className="kv ui-lead"><span>Left <b>{Math.ceil(timeLeft / 1000)} s</b></span><span>Score <b>{score}</b> of {askRef.current.points}</span></p>
        </>
      ) : (
        <>
          {phase === 'done' && <p className="ui-prompt">{score} {score === 1 ? 'point' : 'points'}.{newBest ? ` Your best as ${sideName(orientation)}.` : ''} {hits} right, {clicks - hits} wrong. The aim was {askRef.current.points}.</p>}
          <Segmented value={orientation} label="Side" onChange={setOrientation} options={[{ value: 'white', label: 'As White' }, { value: 'black', label: 'As Black' }]} />
          <p>Your aim as {sideName(orientation)} at this level: {coordinatesTarget(state.level, orientation)} points.</p>
        </>
      )}
    </Shell>
  );
}
