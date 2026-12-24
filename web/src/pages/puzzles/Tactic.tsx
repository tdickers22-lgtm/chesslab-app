import { useEffect } from 'react';
import { evenShare, shareText, type TacticItem } from '../../../../shared/modes';
import { api } from '../../lib/api';
import { usePrefs } from '../../lib/settings';
import { BarRating, RatedLine, useRated } from '../../ratings/SectionRating';
import { outbox, useTrainer } from '../../trainer/browser';
import { played } from '../../trainer/say';
import TrainerView from '../../trainer/TrainerView';
import { Button } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Page } from '../../ui/Page';
import { useModeNumbers, useNext } from './useNext';
import './puzzles.css';

const names = (fen: string, ucis: readonly string[]) => ucis.map((u) => played(fen, u)?.san).filter(Boolean).join(', ');

export default function Tactic() {
  const his = usePrefs(), { n, again } = useModeNumbers();
  const [got, take] = useRated();
  const [t, s] = useTrainer((task, a) => {
    outbox.send('/modes/answer', {
      mode: 'tactic', item: task.key.split('.')[0], ok: a.ok, timeMs: a.timeMs, ts: Date.now(),
      choice: a.how === 'shown' ? 'shown' : a.how === 'page' && !a.moves.length ? 'none' : 'move',
    }, { ok: (r) => { take(task.key)(r); again(); } });
  });
  const { data, busy, error, next } = useNext<TacticItem>(t, async () => {
    const { item: x } = await api<{ item: TacticItem }>('/modes/next/tactic', { signal: AbortSignal.timeout(20_000) });
    return { data: x, task: { key: x.id, fen: x.fen, setup: x.setup, line: x.line, puzzleId: x.puzzleId, lineIsAll: true, quiet: x.kind === 'quiet' ? x.good ?? [] : undefined } };
  });
  useEffect(next, [next]);
  if (error) return <Page><EmptyState title="No position came back" body={error} action={<Button onClick={next}>Try again</Button>} /></Page>;

  const none = () => {
    if (!data) return;
    const at = s.frames[s.frames.length - 1].fen;
    if (data.kind === 'quiet') t.settle(true, { tone: 'right', title: 'Nothing is forced here', body: `About equally good: ${names(at, data.good ?? [])}.` });
    else t.settle(false, { tone: 'wrong', title: 'There was something here', body: `It starts with ${played(at, data.line[0])?.san}.` }, { line: data.line, play: data.line.length });
  };
  const start = s.frames.length <= 2, both = n && evenShare(n.tactic.there, n.tactic.quiet);
  return (
    <TrainerView t={t} s={s} loading={busy ? 'Finding a position' : null} onNext={next} autoNext={his['puzzles.next']} prompt="Is there a tactic? Play it, or say that nothing is forced."
      answers={(
        <>
          {start && <Button variant="main" onClick={none} disabled={busy}>Nothing forced</Button>}
          {(!start || (s.result && data?.kind === 'tactic')) && <Button variant="plain" onClick={() => { void t.show(); }}>Show</Button>}
        </>
      )}
      outcome={<RatedLine section="tactic" got={got[s.task?.key ?? '']} puzzle={data?.kind === 'tactic' ? data.rating : undefined}><p className="ui-muted">{data?.kind === 'tactic' ? 'A Lichess puzzle.' : 'From a master game. The best moves here are about equal for Stockfish, and no capture or check wins anything.'}</p></RatedLine>}
      source={data?.gameUrl && <p><a href={data.gameUrl} target="_blank" rel="noreferrer">The game it comes from, on Lichess</a></p>}
      foot={n && (
        <>
          <p className="kv"><span>Tactics found <b>{shareText(n.tactic.there)}</b></span><span>Quiet ones seen <b>{shareText(n.tactic.quiet)}</b></span></p>
          <p>{both !== null ? `Together ${Math.round(100 * both)}%. ` : ''}Half of them are quiet, so the same answer every time gives 50%.</p>
        </>
      )}
    >
      <BarRating id="tactic" />
    </TrainerView>
  );
}
