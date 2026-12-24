import { useCallback, useEffect, useRef, useState } from 'react';
import Shell from './Shell';
import SquareBoard from './SquareBoard';
import type { Arrow } from './SquareBoard';
import { Button } from '../../ui/Button';
import {
  knightBfs, knightMoves, pathTo, playBad, playGood, playLevelUp, queenRays,
  randomSquare, useFlashes,
} from './common';
import type { DrillProps, SBPiece } from './common';

interface LevelCfg { dist: number; lava: number; queen: boolean }
const LEVELS: LevelCfg[] = [
  { dist: 2, lava: 0, queen: false },
  { dist: 3, lava: 0, queen: false },
  { dist: 4, lava: 0, queen: false },
  { dist: 3, lava: 4, queen: false },
  { dist: 4, lava: 6, queen: false },
  { dist: 5, lava: 8, queen: false },
  { dist: 3, lava: 0, queen: true },
  { dist: 4, lava: 0, queen: true },
  { dist: 4, lava: 4, queen: true },
  { dist: 5, lava: 6, queen: true },
];

interface KPuzzle {
  level: number;
  start: string;
  target: string;
  lava: Set<string>;
  queen?: string;
  hot: Set<string>;
  minDist: number;
  distT: Map<string, number>;
  optimal: string[];
  allowed: (sq: string) => boolean;
}

function generate(level: number): KPuzzle {
  const cfg = LEVELS[Math.min(LEVELS.length, Math.max(1, level)) - 1];
  for (let attempt = 0; attempt < 500; attempt++) {
    const queen = cfg.queen ? randomSquare() : undefined;
    const hot = queen ? queenRays(queen) : new Set<string>();
    if (queen) hot.add(queen);
    const start = randomSquare(hot);
    const lava = new Set<string>();
    let guard = 0;
    while (lava.size < cfg.lava && guard++ < 200) {
      const s = randomSquare([start, ...(queen ? [queen] : []), ...lava]);
      if (!hot.has(s)) lava.add(s);
    }
    const allowed = (sq: string) => !hot.has(sq) && !lava.has(sq);
    const { dist, parent } = knightBfs(start, allowed);
    const targets = [...dist.entries()].filter(([s, d]) => d === cfg.dist && s !== start).map(([s]) => s);
    if (!targets.length) continue;
    const target = targets[Math.floor(Math.random() * targets.length)];
    const distT = knightBfs(target, allowed).dist;
    return { level, start, target, lava, queen, hot, minDist: cfg.dist, distT, optimal: pathTo(target, parent), allowed };
  }

  const start = randomSquare();
  const { dist, parent } = knightBfs(start, () => true);
  const target = [...dist.entries()].find(([, d]) => d === 3)![0];
  return {
    level, start, target, lava: new Set(), hot: new Set(), minDist: 3,
    distT: knightBfs(target, () => true).dist, optimal: pathTo(target, parent), allowed: () => true,
  };
}

function optimalFrom(sq: string, p: KPuzzle): string[] {
  const path = [sq];
  let cur = sq;
  let d = p.distT.get(sq) ?? 0;
  while (d > 0) {
    const nxt = knightMoves(cur).find((n) => p.allowed(n) && p.distT.get(n) === d - 1);
    if (!nxt) break;
    path.push(nxt);
    cur = nxt;
    d -= 1;
  }
  return path;
}

export default function KnightPath({ state, maxLevel, report, moved, onBack }: DrillProps) {
  const [puzzle, setPuzzle] = useState<KPuzzle>(() => generate(state.level));
  const [cur, setCur] = useState(puzzle.start);
  const [trail, setTrail] = useState<string[]>([puzzle.start]);
  const [status, setStatus] = useState<'play' | 'won' | 'lost'>('play');
  const [failWhy, setFailWhy] = useState('');
  const [arrows, setArrows] = useState<Arrow[]>([]);
  const [marks, flash] = useFlashes();
  const levelRef = useRef(state.level);
  levelRef.current = state.level;
  const busyRef = useRef(false);

  const retryRef = useRef(false);

  const level = puzzle.level;
  const cfg = LEVELS[Math.min(LEVELS.length, level) - 1];
  const showHeat = level === 7;

  const next = useCallback((lvl: number) => {
    const p = generate(lvl);
    setPuzzle(p);
    setCur(p.start);
    setTrail([p.start]);
    setStatus('play');
    setFailWhy('');
    setArrows([]);
    busyRef.current = false; retryRef.current = false;
  }, []);
  const tryAgain = () => {
    setCur(puzzle.start); setTrail([puzzle.start]); setStatus('play'); setFailWhy(''); setArrows([]);
    busyRef.current = false; retryRef.current = true;
  };

  const used = trail.length - 1;
  const left = puzzle.minDist - used;

  const onSquare = (sq: string) => {
    if (status !== 'play' || busyRef.current || sq === cur) return;
    if (!knightMoves(cur).includes(sq)) {
      flash(sq, 'flash-bad', 250);
      return;
    }
    if (!puzzle.allowed(sq)) {

      busyRef.current = true;
      playBad();
      setTrail((t) => [...t, sq]);
      setStatus('lost');
      setFailWhy(puzzle.lava.has(sq) ? `${sq} is closed.` : `The queen attacks ${sq}.`);
      const back = optimalFrom(cur, puzzle);
      setArrows([
        { from: cur, to: sq, brush: 'red' },
        ...back.slice(0, -1).map((s, i) => ({ from: s, to: back[i + 1], brush: 'blue' as const })),
      ]);
      if (!retryRef.current) void report(false, { level });
      return;
    }
    const newUsed = used + 1;
    if (sq === puzzle.target && newUsed <= puzzle.minDist) {
      busyRef.current = true;
      playGood();
      flash(sq, 'flash-good', 700);
      setTrail((t) => [...t, sq]);
      setCur(sq);
      setStatus('won');
      if (retryRef.current) { window.setTimeout(() => next(levelRef.current), 850); return; }
      void report(true, { score: level, level }).then((st) => {
        const now = st?.drills.knightPath.level ?? levelRef.current;
        if (now > level) playLevelUp();
        window.setTimeout(() => next(now), 850);
      });
      return;
    }
    const dt = puzzle.distT.get(sq);
    if (dt === undefined || dt > puzzle.minDist - newUsed) {

      busyRef.current = true;
      playBad();
      setStatus('lost');
      setFailWhy(`From ${sq} it takes longer than ${puzzle.minDist} moves.`);
      const back = optimalFrom(cur, puzzle);
      setArrows([
        { from: cur, to: sq, brush: 'red' },
        ...back.slice(0, -1).map((s, i) => ({ from: s, to: back[i + 1], brush: 'blue' as const })),
      ]);
      setTrail((t) => [...t, sq]);
      if (!retryRef.current) void report(false, { level });
      return;
    }
    setTrail((t) => [...t, sq]);
    setCur(sq);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (status === 'lost' && (e.key === ' ' || e.key === 'Enter' || e.key === 'n')) {
        e.preventDefault();
        next(levelRef.current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [status, next]);

  const pieces: Record<string, SBPiece> = { [cur]: { role: 'knight', color: 'white' } };
  if (puzzle.queen) pieces[puzzle.queen] = { role: 'queen', color: 'black' };
  const boardMarks: Record<string, string> = { ...marks };
  for (const s of puzzle.lava) boardMarks[s] = `lava ${boardMarks[s] || ''}`;
  if (showHeat) for (const s of puzzle.hot) if (s !== puzzle.queen) boardMarks[s] = `heat ${boardMarks[s] || ''}`;
  for (const s of trail.slice(0, -1)) boardMarks[s] = `trail ${boardMarks[s] || ''}`;
  boardMarks[puzzle.target] = `target ${boardMarks[puzzle.target] || ''}`;

  return (
    <Shell
      id="knightPath" title="Knight path"
      explainer="Bring the knight to the ring in as few moves as possible. Later some squares are closed, then a queen guards the board."
      state={state} maxLevel={maxLevel} moved={moved}
      bestLabel={`level ${Math.max(state.best, state.level)}`}
      onBack={onBack}
      board={<SquareBoard pieces={pieces} marks={boardMarks} arrows={arrows} onSquare={onSquare} coords />}
      actions={(
        <>
          <Button variant="quiet" onClick={onBack}>All drills</Button>
          {status === 'lost' && <Button variant="plain" onClick={tryAgain}>Try again</Button>}
          {status === 'lost' && <Button className="end" onClick={() => next(levelRef.current)}>Next</Button>}
        </>
      )}
    >
      {status === 'play' && <p className="ui-prompt">Knight to {puzzle.target}, {Math.max(0, left)} {left === 1 ? 'move' : 'moves'} left.</p>}
      {status === 'won' && <p className="ui-prompt ui-ok">Right, {puzzle.minDist} moves.</p>}
      {status === 'lost' && <><p className="ui-prompt ui-error">{failWhy}</p><p>The blue arrows show a shortest way.</p></>}
      {cfg.lava > 0 && <p className="ui-muted">{cfg.lava} squares are closed.</p>}
      {cfg.queen && <p className="ui-muted">Stay off every square the queen attacks.{showHeat ? ' They are tinted on this level only.' : ''}</p>}
    </Shell>
  );
}
