import { useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { shareText, type TwoMove, type TwoQuestion } from '../../../../shared/modes';
import { api } from '../../lib/api';
import { moveName, usePrefs } from '../../lib/settings';
import { BarRating, RatedLine, useRated } from '../../ratings/SectionRating';
import { outbox, useTrainer } from '../../trainer/browser';
import { played } from '../../trainer/say';
import TrainerView from '../../trainer/TrainerView';
import { Button } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Page } from '../../ui/Page';
import { atMove } from './cardTask';
import { evalText, useModeNumbers, useNext } from './useNext';
import './puzzles.css';

const FROM = { own: 'From one of your games.', puzzle: 'From somebody else\u2019s game.', master: 'From somebody else\u2019s game.' } as const;
const IN = { own: '', puzzle: 'in a game on Lichess', master: 'in a master game' } as const;

type Choice = 'loses' | 'safe' | 'both' | 'shown';

export default function TwoMoves() {
  const his = usePrefs(), { n, again } = useModeNumbers();
  const [got, take] = useRated();
  const choice = useMemo(() => ({ now: 'shown' as Choice }), []);
  const [t, s] = useTrainer((task, a) => {
    outbox.send('/modes/answer', { mode: 'two', item: task.key.split('.')[0], choice: choice.now, ok: a.ok, timeMs: a.timeMs, ts: Date.now() }, { ok: (r) => { take(task.key)(r); again(); } });
  });
  const { data, busy, error, next } = useNext<TwoQuestion>(t, async () => {
    const { item: x } = await api<{ item: TwoQuestion }>('/modes/next/two', { signal: AbortSignal.timeout(20_000) });
    return { data: x, task: { key: x.id, fen: x.fen, line: [], fixed: true } };
  });
  useEffect(next, [next]);
  const arrows = useMemo(() => data?.moves.map((m) => ({ orig: m.uci.slice(0, 2), dest: m.uci.slice(2, 4), brush: 'blue' })), [data]);
  if (error) return <Page><EmptyState title="No position came back" body={error} action={<Button onClick={next}>Try again</Button>} /></Page>;

  const san = (m: TwoMove) => (data ? played(data.fen, m.uci)?.san ?? m.uci : '');
  const answer = (m: TwoMove | null) => {
    if (!data) return;
    const loses = data.moves.find((x) => x.loses), [a, b] = data.moves, other = data.moves.find((x) => x !== loses)!;
    choice.now = !m ? 'both' : m === loses ? 'loses' : 'safe';
    const ok = loses ? m === loses : !m;
    const say = loses
      ? { title: `${san(loses)} loses`, body: `The engine gives ${evalText(loses.cp)} after it and ${evalText(other.cp)} after ${san(other)}.` }
      : { title: 'Both are safe', body: `The engine gives ${evalText(a.cp)} after ${san(a)} and ${evalText(b.cp)} after ${san(b)}.` };
    t.settle(ok, { tone: ok ? 'right' : 'wrong', ...say }, loses ? { line: [loses.uci, ...loses.after], play: 2 } : { line: [data.played, ...data.moves.find((x) => x.uci === data.played)!.after] });
  };
  return (
    <TrainerView t={t} s={s} loading={busy ? 'Finding a position' : null} onNext={next} autoNext={his['puzzles.next']} arrows={arrows}
      prompt="Does one of these two moves lose, or are both safe?" about={data && FROM[data.from]}
      answers={data && (
        <>
          {data.moves.map((m) => <Button key={m.uci} variant="plain" onClick={() => answer(m)} disabled={busy}>{moveName(san(m))} loses</Button>)}
          <Button variant="plain" onClick={() => answer(null)} disabled={busy}>Both safe</Button>
        </>
      )}
      outcome={data && <RatedLine section="two" got={got[s.task?.key ?? '']}><p className="ui-muted">{data.from === 'own' ? `You played ${moveName(played(data.fen, data.played)?.san ?? '')}.` : `${moveName(played(data.fen, data.played)?.san ?? '')} was played ${IN[data.from]}.`}</p></RatedLine>}
      source={data?.game && <p><Link to={atMove(data.game, data.ply)}>Open the game</Link></p>}
      foot={n && (
        <>
          <p className="kv"><span>Losing moves seen <b>{shareText(n.two.loses)}</b></span><span>Safe pairs seen as safe <b>{shareText(n.two.fine)}</b></span></p>
          <p>In half of the positions both moves are safe.</p>
        </>
      )}
    >
      <BarRating id="two" />
    </TrainerView>
  );
}
