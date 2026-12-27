import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Chess } from 'chess.js';
import { moveName, viewSide } from '../lib/settings';
import { sfx } from '../lib/sound';
import { useStudyBusy } from '../lib/studyTracker';
import Board from './Board';
import { api } from '../lib/api';
import { playoutBody, playoutDefender, playoutPrompt, playoutState, type PlayoutServerStatus } from '../lib/playout';
import { Button } from '../ui/Button';
import { StepBar } from '../ui/StepBar';
import { Verdict } from '../ui/Verdict';
import StepSplit, { LessonCoach, useInView } from '../pages/courses/StepSplit';
import type { PlayoutTarget } from '../../../shared/types';

interface Frame { fen: string; san?: string; last?: [string, string] }
const REPLY_MS = 350;
const after = (fen: string, uci: string): Frame | null => {
  try { const c = new Chess(fen), m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); return { fen: c.fen(), san: m.san, last: [m.from, m.to] }; } catch { return null; }
};

export default function PlayoutBoard({ initialFen, goal, prompt, target, kicker, intro, says, end, onMoved, onDone, children }: {
  initialFen: string;
  goal: 'win' | 'draw';

  prompt?: string | null;

  target?: PlayoutTarget | null;
  kicker?: string;
  intro?: string | null;

  says?: ReactNode;

  end?: ReactNode;

  onMoved?: () => void;

  onDone?: (reached: boolean) => void;
  children?: ReactNode;
}) {
  const spec = { goal, prompt, target };
  const [asking, setAsking] = useState(false);
  const [line, setLine] = useState<Frame[]>([{ fen: initialFen }]);
  const [at, setAt] = useState(0);
  const [status, setStatus] = useState<PlayoutServerStatus>('continue');
  const [reason, setReason] = useState<string | undefined>();
  const [answer, setAnswer] = useState<{ from: string; to: string; san: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [turned, setTurned] = useState(false);
  const cb = useRef({ onMoved, onDone });
  cb.current = { onMoved, onDone };

  const run = useRef(0);
  const color = initialFen.split(' ')[1] === 'w' ? 'white' : 'black';
  const moves = useMemo(() => line.filter((f, i) => i > 0 && f.fen.split(' ')[1] !== initialFen.split(' ')[1]).length, [line, initialFen]);
  const state = playoutState(status, moves, spec, reason);
  const live = !state.finished, end_ = line.length - 1, here = line[Math.min(at, end_)];
  useStudyBusy('course-playout', live);
  const put = (l: Frame[]) => { setLine(l); setAt(l.length - 1); };
  const reset = useCallback(() => { run.current++; put([{ fen: initialFen }]); setStatus('continue'); setReason(undefined); setAnswer(null); setError(''); setBusy(false); }, [initialFen]);
  useEffect(reset, [reset]);

  const takeBack = () => {
    run.current++;
    let n = line.length - 1;
    while (n > 0 && line[n].fen.split(' ')[1] === initialFen.split(' ')[1]) n--;
    put(line.slice(0, Math.max(1, n))); setStatus('continue'); setReason(undefined); setAnswer(null); setError(''); setBusy(false);
  };

  const play = async (from: string, to: string, promotion?: string) => {
    if (busy || !live) return;
    const uci = from + to + (promotion ?? ''), was = line, mine = after(line[end_].fen, uci);
    if (!mine) return;
    const mineRun = ++run.current;
    setBusy(true); setError(''); put([...was, mine]);
    cb.current.onMoved?.();
    try {
      const [r] = await Promise.all([
        api<{ fen: string; status: PlayoutServerStatus; reason?: string; reply?: string; best?: string }>('/playout/move', { json: playoutBody(was[was.length - 1].fen, uci, spec) }),
        new Promise((go) => { window.setTimeout(go, REPLY_MS); }),
      ]);
      if (mineRun !== run.current) return;
      const reply = r.reply ? after(mine.fen, r.reply) : null, best = r.best ? after(mine.fen, r.best) : null;
      put([...was, mine, ...(reply ? [reply] : [])]);
      setStatus(r.status); setReason(r.reason);
      setAnswer(best && r.best ? { from: r.best.slice(0, 2), to: r.best.slice(2, 4), san: best.san! } : null);
      const now = playoutState(r.status, moves + 1, spec, r.reason);
      if (now.finished) { (now.reached ? sfx.success : sfx.error)(); cb.current.onDone?.(now.reached); }
    } catch {
      if (mineRun !== run.current) return;
      put(was);
      setError(target?.engine ? 'The engine could not check this move. Please try again.' : 'The tablebase could not check this move. Please try again.');
    } finally { if (mineRun === run.current) setBusy(false); }
  };

  const row = useInView(moves > 0 ? [status, state.finished, busy && moves === 1, error].join() : '', '.ui-verdict, .ls-feedback');
  const side = viewSide(color, turned);
  return (
    <StepSplit look={{ fen: here.fen, side }}
      controls={<><StepBar at={at} end={end_} onGo={setAt} onFlip={() => setTurned(!turned)} />{here.san && <span className="ui-muted mono">{moveName(here.san)}</span>}</>}
      board={<Board fen={here.fen} lastMove={here.last} orientation={side} movableColor={!busy && live && at === end_ ? color : 'none'} onMove={play}
        overlays={answer && at === end_ ? [{ orig: answer.from, dest: answer.to, brush: 'threat' }] : undefined} />}>
      {kicker && <div className="ls-kicker">{kicker}</div>}
      {says ?? <p className="ls-prompt">{playoutPrompt(spec)}</p>}
      {says && target?.engine && <p className="ls-note">Keep your advantage for {Math.ceil((target.holdPlies ?? 2) / 2)} moves. Stockfish 18 defends.</p>}
      {!says && playoutDefender(spec) && <p className="ls-note">{playoutDefender(spec)}</p>}
      {intro && <p className="ls-note">{intro}</p>}
      {state.finished
        ? <Verdict tone={state.reached ? 'right' : 'wrong'} title={state.reached ? 'Done' : here.san && at === end_ ? `${moveName(here.san)} lets it slip` : 'Not this time'}>
          <p>{answer ? `${color === 'white' ? 'Black' : 'White'} answers ${moveName(answer.san)}. ` : ''}{state.message}</p>
        </Verdict>
        : <p className="ls-feedback" aria-live="polite">{busy ? (target?.engine ? 'Stockfish is thinking.' : 'Checking.') : state.message}</p>}
      {state.finished && end}
      {error && <p role="alert" className="feedback-bad">{error}</p>}
      <div className="ls-actions" ref={row}>
        {moves > 0 && !state.reached && <Button size="sm" variant={live ? 'plain' : undefined} disabled={busy} onClick={takeBack}>Take the move back</Button>}
        {moves > 0 && <Button variant="plain" size="sm" onClick={reset}>Start again</Button>}
        <Button variant="plain" size="sm" onClick={() => setAsking(!asking)}>{asking ? 'Close the Coach' : 'Ask about this position'}</Button>
      </div>
      {asking && <LessonCoach fen={here.fen} />}
      {children}
    </StepSplit>
  );
}
