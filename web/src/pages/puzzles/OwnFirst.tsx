import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { DefendOwn } from '../../../../shared/modes';
import type { Puzzle } from '../../../../shared/types';
import { api } from '../../lib/api';
import { moveName, usePrefs } from '../../lib/settings';
import { BarRating, RatedLine, useRated } from '../../ratings/SectionRating';
import { outbox, useTrainer } from '../../trainer/browser';
import { played } from '../../trainer/say';
import type { Task } from '../../trainer/trainer';
import TrainerView from '../../trainer/TrainerView';
import { Button } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Page } from '../../ui/Page';
import { atMove, cardTask, type Card } from './cardTask';
import { useNext } from './useNext';
import './puzzles.css';

type Item =
  | { from: 'card'; id: number; game?: string; about: string; themes: string[] }
  | { from: 'bank'; item: DefendOwn; about: string }
  | { from: 'lichess'; puzzle: Puzzle; about: string };
interface Mode { track: 'chances' | 'defend'; prompt: string; lichess: string }
const MODES: Record<Mode['track'], Mode> = {
  chances: { track: 'chances', prompt: 'Your opponent has just slipped. Find how to punish it.', lichess: 'A Lichess puzzle.' },

  defend: { track: 'defend', prompt: 'Find the move that saves the game.', lichess: 'A Lichess puzzle. You were losing and your opponent slipped.' },
};
const moveNo = (ply: number) => Math.ceil(ply / 2);

export default function OwnFirst({ track }: { track: Mode['track'] }) {
  const m = MODES[track], his = usePrefs();
  const [got, take] = useRated(), [tally, setTally] = useState({ right: 0, not: 0 }), [left, setLeft] = useState<number | null>(null);
  const turn = useRef(0), cards = useRef<Card[] | null>(null), had = useRef(new Set<number>()), now = useRef<Item | null>(null);
  const [t, s] = useTrainer((task, a) => {
    setTally((x) => (a.ok ? { ...x, right: x.right + 1 } : { ...x, not: x.not + 1 }));
    const x = now.current, base = { timeMs: a.timeMs, ts: Date.now() }, on = { ok: take(task.key) };
    if (x?.from === 'card') { had.current.add(x.id); setLeft((n) => (n === null ? n : Math.max(0, n - (a.ok ? 1 : 0)))); outbox.send('/model/srs/review', { ...base, cardId: x.id, pass: a.ok, page: 'chances' }, on); }
    if (x?.from === 'bank') outbox.send('/modes/answer', { ...base, mode: 'defend', kind: 'own', item: x.item.id, ok: a.ok }, on);
    if (x?.from === 'lichess') outbox.send('/model/attempt', { ...base, track, puzzleId: x.puzzle.id, success: a.ok, moves: a.moves }, on);
  });

  const own = async (): Promise<{ data: Item; task: Task } | null> => {
    if (track === 'defend') {
      const r = await api<{ item: DefendOwn | null; left: number }>('/modes/next/defend', { signal: AbortSignal.timeout(20_000) });
      setLeft(r.left);
      return r.item && { data: { from: 'bank', item: r.item, about: `From your game, move ${moveNo(r.item.ply)}. ${r.item.level ? 'One or two moves keep it about level, the others do not.' : 'You were worse, and one or two moves held.'}` }, task: { key: r.item.id, fen: r.item.fen, setup: r.item.setup, line: [r.item.best] } };
    }
    if (!cards.current?.length) {
      const q = await api<{ cards: Card[]; pool: { total: number } }>('/model/srs/chances', { signal: AbortSignal.timeout(20_000) });
      cards.current = q.cards.filter((c) => !had.current.has(c.id)); setLeft(q.pool.total);
    }
    const c = cards.current.shift();
    if (!c) return null;
    const k = cardTask(c);
    return { data: { from: 'card', id: c.id, game: k.game, about: `From your game${c.data?.ply ? `, move ${moveNo(c.data.ply)}` : ''}.`, themes: k.themes }, task: k.task };
  };
  const lichess = async (): Promise<{ data: Item; task: Task }> => {
    const d = await api<{ puzzle: Puzzle }>(`/model/next?track=${track}`, { signal: AbortSignal.timeout(20_000) });
    return { data: { from: 'lichess', puzzle: d.puzzle, about: m.lichess }, task: { key: d.puzzle.id, puzzleId: d.puzzle.id, fen: d.puzzle.fen, setup: d.puzzle.moves[0], line: d.puzzle.moves.slice(1), lineIsAll: true } };
  };
  const { data, busy, error, next } = useNext<Item>(t, async () => {
    const mine = turn.current++ % 3 !== 2, r = (mine ? await own() : null) ?? await lichess();
    now.current = r.data;
    return r;
  });
  useEffect(next, [next, track]);
  if (error) return <Page><EmptyState title="No position came back" body={error} action={<Button onClick={next}>Try again</Button>} /></Page>;

  const r = got[s.task?.key ?? ''], game = data?.from === 'card' ? data.game : data?.from === 'bank' ? atMove(data.item.game, data.item.ply) : undefined;
  const base = s.frames[s.task?.setup ? 1 : 0]?.fen;
  return (
    <TrainerView t={t} s={s} loading={busy ? 'Finding a position' : null} onNext={next} autoNext={his['puzzles.next']} prompt={m.prompt} about={data?.about}
      head={data?.from === 'lichess' && s.result === null && his['puzzles.showRating'] && <span className="ui-muted">Rated {data.puzzle.rating}</span>}
      outcome={data && (
        <RatedLine section={track} got={r} puzzle={data.from === 'lichess' ? data.puzzle.rating : undefined} themes={data.from === 'card' ? data.themes : undefined}>
          {data.from === 'bank' && base && <p className="ui-muted">You played {moveName(played(base, data.item.his)?.san ?? '')} in the game.</p>}
        </RatedLine>
      )}
      source={game ? <p><Link to={game}>Open the game</Link></p> : data?.from === 'lichess' && data.puzzle.gameUrl && <p><a href={data.puzzle.gameUrl} target="_blank" rel="noreferrer">The game it comes from, on Lichess</a></p>}
      foot={(
        <>
          <p className="kv"><span>Now <b>{tally.right}</b> right, <b>{tally.not}</b> not</span></p>
          {left !== null && <p>{left ? `${left.toLocaleString('en-US')} from your own games.` : 'None from your own games are left.'}</p>}
        </>
      )}
    >
      <BarRating id={track} />
    </TrainerView>
  );
}
