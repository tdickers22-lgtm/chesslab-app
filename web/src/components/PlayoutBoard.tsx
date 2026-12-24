import { bottomSide } from '../lib/settings';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStudyBusy } from '../lib/studyTracker';
import Board from './Board';
import { api } from '../lib/api';
import { playoutBody, playoutDefender, playoutPrompt, playoutState, type PlayoutServerStatus } from '../lib/playout';
import { Button } from '../ui/Button';
import StepSplit, { LessonCoach } from '../pages/courses/StepSplit';
import type { PlayoutTarget } from '../../../shared/types';

export default function PlayoutBoard({ initialFen, goal, prompt, target, kicker, intro, onMoved, onDone, children }: {
  initialFen: string;
  goal: 'win' | 'draw';

  prompt?: string | null;

  target?: PlayoutTarget | null;
  kicker?: string;
  intro?: string | null;

  onMoved?: () => void;

  onDone?: (reached: boolean) => void;
  children?: ReactNode;
}) {
  const spec = { goal, prompt, target };
  const [asking, setAsking] = useState(false);
  const [fen, setFen] = useState(initialFen);
  const [status, setStatus] = useState<PlayoutServerStatus>('continue');
  const [reason, setReason] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [moves, setMoves] = useState(0);
  const cb = useRef({ onMoved, onDone });
  cb.current = { onMoved, onDone };
  const state = playoutState(status, moves, spec, reason);
  const live = !state.finished;
  useStudyBusy('course-playout', live);
  const color = initialFen.split(' ')[1] === 'w' ? 'white' : 'black';
  const reset = () => { setFen(initialFen); setStatus('continue'); setReason(undefined); setMoves(0); setError(''); };
  useEffect(reset, [initialFen]);

  const play = async (from: string, to: string, promotion?: string) => {
    if (busy || !live) return;
    setBusy(true); setError('');
    cb.current.onMoved?.();
    try {
      const r = await api<{ fen: string; status: PlayoutServerStatus; reason?: string }>('/playout/move', { json: playoutBody(fen, from + to + (promotion ?? ''), spec) });
      const n = moves + 1;
      setFen(r.fen); setStatus(r.status); setReason(r.reason); setMoves(n);
      const after = playoutState(r.status, n, spec, r.reason);
      if (after.finished) cb.current.onDone?.(after.reached);
    } catch {
      setError(target?.engine ? 'The engine could not check this move. Please try again.' : 'The tablebase could not check this move. Please try again.');
    } finally { setBusy(false); }
  };

  return (
    <StepSplit board={<Board fen={fen} orientation={bottomSide(color)} movableColor={!busy && live ? color : 'none'} onMove={play} />}>
      {kicker && <div className="ls-kicker">{kicker}</div>}
      <p className="ls-prompt">{playoutPrompt(spec)}</p>
      {playoutDefender(spec) && <p className="ls-note">{playoutDefender(spec)}</p>}
      {intro && <p className="ls-note">{intro}</p>}
      <p className={`ls-feedback${state.finished ? (state.reached ? ' feedback-good' : ' feedback-bad') : ''}`} aria-live="polite">
        {busy ? 'Checking…' : state.message}
      </p>
      {error && <p role="alert" className="feedback-bad">{error}</p>}
      <div className="ls-actions">
        <Button variant="plain" size="sm" onClick={reset}>Start again</Button>
        <Button variant="plain" size="sm" onClick={() => setAsking(!asking)}>{asking ? 'Close the Coach' : 'Ask about this position'}</Button>
      </div>
      {asking && <LessonCoach fen={fen} />}
      {children}
    </StepSplit>
  );
}
