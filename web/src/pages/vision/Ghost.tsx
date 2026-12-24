import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import Board from '../../components/Board';
import Shell, { lookingAt } from './Shell';
import SquareBoard from './SquareBoard';
import { PiecePalette } from './Shell';
import { Button } from '../../ui/Button';
import { Verdict } from '../../ui/Verdict';
import { fetchPosition, piecesOf, playBad, playGood, playLevelUp } from './common';
import type { DrillProps, Role, SBPiece, ServerPosition } from './common';

type Phase = 'loading' | 'peek' | 'build' | 'result' | 'error';

const piecesForLevel = (level: number) => Math.min(30, 4 + 2 * level);
const peekSeconds = (level: number, total: number) => Math.max(5, Math.round(3 + total * 0.8 - level * 0.4));

interface Diff { correct: number; total: number; placedCount: number; acc: number; pass: boolean }

export default function Ghost({ state, maxLevel, report, moved, onBack }: DrillProps) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [pos, setPos] = useState<ServerPosition | null>(null);
  const [truth, setTruth] = useState<Record<string, SBPiece>>({});
  const [placed, setPlaced] = useState<Record<string, SBPiece>>({});
  const [brush, setBrush] = useState<SBPiece | null>({ role: 'pawn', color: 'white' });
  const [peekLeft, setPeekLeft] = useState(0);
  const [peekTotal, setPeekTotal] = useState(1);
  const [diff, setDiff] = useState<Diff | null>(null);
  const [err, setErr] = useState('');
  const levelRef = useRef(state.level);
  levelRef.current = state.level;

  const atRef = useRef(state.level);
  const runRef = useRef(0);

  const retryRef = useRef(false);

  const total = Object.keys(truth).length;

  const start = useCallback(async (level: number) => {
    const id = ++runRef.current;
    retryRef.current = false; atRef.current = level;
    setPhase('loading');
    setPlaced({});
    setDiff(null);
    try {
      const target = piecesForLevel(level);
      const p = await fetchPosition(Math.max(4, target - 1), Math.min(32, target + 1));
      if (runRef.current !== id) return;
      const t = piecesOf(new Chess(p.fen));
      const k = peekSeconds(level, Object.keys(t).length);
      setPos(p);
      setTruth(t);
      setPeekTotal(k);
      setPeekLeft(k);
      setPhase('peek');
    } catch (e) {
      if (runRef.current === id) { setErr(String(e)); setPhase('error'); }
    }
  }, []);

  useEffect(() => { void start(state.level); }, [start]);
  useEffect(() => () => { runRef.current += 1; }, []);

  useEffect(() => {
    if (phase !== 'peek') return;
    const t0 = Date.now();
    const k = peekLeft;
    const iv = window.setInterval(() => {
      const left = k - (Date.now() - t0) / 1000;
      if (left <= 0) { window.clearInterval(iv); setPhase('build'); }
      else setPeekLeft(left);
    }, 100);
    return () => window.clearInterval(iv);

  }, [phase]);

  const onSquare = (sq: string) => {
    if (phase !== 'build') return;
    setPlaced((m) => {
      const n = { ...m };
      const cur = n[sq];
      if (brush === null || (cur && cur.role === brush.role && cur.color === brush.color)) delete n[sq];
      else n[sq] = brush;
      return n;
    });
  };

  const grade = useCallback(() => {
    if (phase !== 'build' || Object.keys(placed).length === 0) return;
    let correct = 0;
    for (const [sq, p] of Object.entries(placed)) {
      const t = truth[sq];
      if (t && t.role === p.role && t.color === p.color) correct += 1;
    }
    const placedCount = Object.keys(placed).length;
    const acc = total ? correct / Math.max(total, placedCount) : 0;
    const pass = acc >= 0.9;
    setDiff({ correct, total, placedCount, acc, pass });
    setPhase('result');
    if (pass) { playGood(); } else { playBad(); }
    if (retryRef.current) return;
    void report(pass, { score: pass ? total : undefined, level: atRef.current }).then((st) => {
      if (pass && st && st.drills.ghost.level > state.level) playLevelUp();
    });
  }, [phase, placed, truth, total, report, state.level]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (lookingAt()) return;
      if (phase === 'build') {
        const roleKeys: Record<string, Role> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
        const k = e.key.toLowerCase();
        if (roleKeys[k]) setBrush((br) => ({ role: roleKeys[k], color: br?.color ?? 'white' }));
        else if (k === 'c') setBrush((br) => (br ? { ...br, color: br.color === 'white' ? 'black' : 'white' } : br));
        else if (k === 'e' || k === 'x') setBrush(null);
        else if (e.key === 'Enter') { e.preventDefault(); grade(); }
      } else if ((phase === 'result' || phase === 'error') && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        void start(levelRef.current);
      } else if (phase === 'peek' && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        setPhase('build');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, grade, start]);

  const resultPieces: Record<string, SBPiece & { ghost?: boolean }> = {};
  const resultMarks: Record<string, string> = {};
  if (phase === 'result') {
    for (const [sq, p] of Object.entries(placed)) {
      const t = truth[sq];
      if (t && t.role === p.role && t.color === p.color) { resultPieces[sq] = p; resultMarks[sq] = 'ok'; }
      else { resultPieces[sq] = p; resultMarks[sq] = 'wrong'; }
    }
    for (const [sq, t] of Object.entries(truth)) {
      const p = placed[sq];
      if (!p || p.role !== t.role || p.color !== t.color) {
        if (!p) { resultPieces[sq] = { ...t, ghost: true }; resultMarks[sq] = 'missed'; }

        else resultMarks[sq] = 'wrong missed';
      }
    }
  }

  const tryAgain = () => { retryRef.current = true; setPlaced({}); setDiff(null); setPeekLeft(peekTotal); setPhase('peek'); };
  const put = Object.keys(placed).length;
  return (
    <Shell
      id="ghost" title="Rebuild the position"
      explainer="See a position for a few seconds, then set it up again. Nine pieces of ten right goes up."
      state={state} maxLevel={maxLevel} moved={moved}
      bestLabel={`${state.best} pieces`}
      onBack={onBack}
      board={phase === 'peek' && pos ? <Board fen={pos.fen} movableColor="none" />
        : phase === 'result' ? <SquareBoard pieces={resultPieces} marks={resultMarks} coords />
          : <SquareBoard pieces={phase === 'build' ? placed : {}} onSquare={phase === 'build' ? onSquare : undefined} coords />}
      look={phase === 'result' && pos ? { fen: pos.fen, line: [], side: null, at: 0, orientation: 'white', onNext: () => void start(levelRef.current) } : null}
      actions={(
        <>
          <Button variant="quiet" onClick={onBack}>All drills</Button>
          {phase === 'peek' && <Button className="end" onClick={() => setPhase('build')}>I have it</Button>}
          {phase === 'build' && <Button className="end" onClick={grade} disabled={put === 0}>Check</Button>}
          {phase === 'result' && diff && !diff.pass && <Button variant="plain" onClick={tryAgain}>Try again</Button>}
          {(phase === 'result' || phase === 'error') && <Button className="end" onClick={() => void start(levelRef.current)}>{phase === 'error' ? 'Try again' : 'Next'}</Button>}
        </>
      )}
    >
      {phase === 'loading' && <p className="ui-muted">Finding a position</p>}
      {phase === 'error' && <p className="ui-error">No position could be loaded. {err}</p>}
      {phase === 'peek' && (
        <>
          <p className="ui-prompt">Remember these {total} pieces. {Math.ceil(peekLeft)} s.</p>
          <div className="vtimebar"><div className="vtimebar-fill" style={{ transform: `scaleX(${peekLeft / peekTotal})` }} /></div>
          <p className="ui-muted">Pawns first, then the kings, then the pieces around them.</p>
        </>
      )}
      {phase === 'build' && (
        <>
          <p className="ui-prompt">Put them back. {put} of {total}.</p>
          <PiecePalette onPick={setBrush} selected={brush} emptyLabel="Take away" />
          <p className="ui-muted">Choose a piece, then click its squares. Again on the same square takes it away.</p>
          <p className="keys ui-muted">K Q R B N P choose a piece, C changes its colour, E takes away</p>
        </>
      )}
      {phase === 'result' && diff && pos && (
        <Verdict tone={diff.pass ? 'right' : 'wrong'} title={`${diff.correct} of ${diff.total} right.`}>
          {diff.placedCount > diff.total && <p>{diff.placedCount - diff.total} too many.</p>}
          {(diff.correct < diff.total || diff.placedCount > diff.total) && <p>Green is right, red is wrong. The faint pieces are the ones you missed.</p>}
          <p className="ui-muted">From a real game, Lichess puzzle {pos.id}.</p>
        </Verdict>
      )}
    </Shell>
  );
}
