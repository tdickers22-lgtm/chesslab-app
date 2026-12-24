import { useEffect, useMemo, useState } from 'react';
import type { Puzzle } from '../../../../shared/types';
import { api } from '../../lib/api';
import { moveName, usePrefs } from '../../lib/settings';
import { BarRating, RatedLine, useRated } from '../../ratings/SectionRating';
import { outbox, useTrainer } from '../../trainer/browser';
import TrainerView from '../../trainer/TrainerView';
import { Button } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Page } from '../../ui/Page';
import { lineText, useNext } from './useNext';
import './puzzles.css';

interface Next { puzzle: Puzzle }

export default function Calculation() {
  const his = usePrefs();
  const [got, take] = useRated(), [tally, setTally] = useState({ right: 0, not: 0 });
  const [t, s] = useTrainer((task, a) => {
    setTally((x) => (a.ok ? { ...x, right: x.right + 1 } : { ...x, not: x.not + 1 }));
    outbox.send('/model/attempt', { track: 'calc', puzzleId: task.puzzleId, success: a.ok, moves: a.moves, timeMs: a.timeMs, ts: Date.now() },
      { ok: take(task.key) });
  });
  const { data, busy, error, next } = useNext<Next>(t, async () => {
    const d = await api<Next>('/model/next?track=calc', { signal: AbortSignal.timeout(20_000) });
    return { data: d, task: { key: d.puzzle.id, puzzleId: d.puzzle.id, fen: d.puzzle.fen, setup: d.puzzle.moves[0], line: d.puzzle.moves.slice(1), lineIsAll: true, atEnd: true } };
  });
  useEffect(next, [next]);

  const first = s.frames[1] ?? s.frames[0], start = first?.fen ?? null, last = first?.last, key = s.task?.key;

  const [gone, setGone] = useState(false), hide = Number(his['calc.hide']), waiting = s.phase !== 'empty' && s.phase !== 'setup' && !s.result;
  useEffect(() => {
    setGone(false);
    if (!hide || !waiting) return;
    const timer = window.setTimeout(() => setGone(true), hide * 1000);
    return () => window.clearTimeout(timer);
  }, [key, hide, waiting]);
  const veil = useMemo(() => (s.phase === 'setup' ? undefined : { fen: gone ? null : start, last }), [start, last, gone, s.phase]);
  const line = start ? lineText(start, s.frames.slice(2).map((f) => f.san!)) : '';
  const inLine = s.phase === 'solving' || s.phase === 'guess' || s.phase === 'reply';

  if (error) return <Page><EmptyState title="No position came back" body={error} action={<Button onClick={next}>Try again</Button>} /></Page>;
  return (
    <TrainerView t={t} s={s} loading={busy ? 'Finding a position' : null} onNext={next} autoNext={his['puzzles.next']} veil={veil} noHint
      prompt={s.phase === 'guess' ? 'What does the other side play?' : 'Play the whole line. The board stands still.'}
      more={inLine && (s.result === null || s.phase !== 'reply') && <Button variant="plain" onClick={() => { void t.show(); }} disabled={s.phase === 'reply'}>Show</Button>}
      head={data && s.result === null && his['puzzles.showRating'] && <span className="ui-muted">Rated {data.puzzle.rating}</span>}
      about={inLine && line ? <span className="tr-line" aria-label="Your line"><b>{moveName(line)}</b></span> : his['calc.replies'] === 'guess' ? 'You find the replies too. You hear how it went at the end.' : 'The replies are given to you. You hear how it went at the end.'}
      outcome={data && <RatedLine puzzle={data.puzzle.rating} section="calc" got={got[key ?? '']} />}
      source={data?.puzzle.gameUrl && <p><a href={data.puzzle.gameUrl} target="_blank" rel="noreferrer">The game it comes from, on Lichess</a></p>}
      foot={<p className="kv"><span>Now <b>{tally.right}</b> right, <b>{tally.not}</b> not</span></p>}
    >
      <BarRating id="calc" />
    </TrainerView>
  );
}
