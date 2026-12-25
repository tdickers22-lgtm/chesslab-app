import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { endgamePage, familyById, familySection, GOAL_TEXT, type EndgameTask } from '../../../../shared/endgames';
import { sectionById } from '../../../../shared/ratings';
import { api } from '../../lib/api';
import { moveName, usePref } from '../../lib/settings';
import { BarRating, RatedLine, useRated } from '../../ratings/SectionRating';
import { outbox, sent, useTrainer } from '../../trainer/browser';
import { played, type Said } from '../../trainer/say';
import type { Answer, Task } from '../../trainer/trainer';
import TrainerView from '../../trainer/TrainerView';
import { Button, ButtonLink } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Page, usePageBar } from '../../ui/Page';
import { atMove } from '../puzzles/cardTask';
import { useNext } from '../puzzles/useNext';

const NEXT_GOAL = { L: { goal: 'W', family: 'lucena-win', label: 'Now win it' }, P: { goal: 'H', family: 'philidor-hold', label: 'Now hold it' } } as const;
const moves = (n: number) => `${n} ${n === 1 ? 'move' : 'moves'}`;

const hisMoves = (a: Pick<Answer, 'moves'>) => Math.ceil(a.moves.length / 2);

export const isSlow = (n: number, best: number): boolean => n > Math.ceil(best * 1.5);

function promptOf(x: EndgameTask): string {
  if (x.goal === 'J') return `${x.strong === 'white' ? 'White' : 'Black'} tries to win. Is it won or drawn?`;
  if (x.goal === 'M') return x.won ? 'Find the move that wins.' : 'Find the move that holds the draw.';
  return `${GOAL_TEXT[x.goal]}.`;
}

function aboutOf(x: EndgameTask, decided: boolean): string | null {
  const f = x.from;
  if (!f) return x.back ? 'You missed this one before. It comes back turned around.' : null;
  const did = decided && f.played ? moveName(played(x.fen, f.played)?.san ?? f.played) : null;
  if (f.players) return `${f.players}${f.year ? `, ${f.year}` : ''}. It was ${x.goal === 'W' ? 'won' : 'a draw'} here, and ${did ?? 'the next move'} gave it away.`;
  const game = `Your game${f.opponent ? ` against ${f.opponent}` : ''}${f.year ? `, ${f.year}` : ''}.`;
  if (x.page === 'convert') return `${game} You were winning here by three pawns or more. Now against Stockfish, a little above your level.`;
  return `${game} You had a ${x.goal === 'W' ? 'win' : 'draw'} here${did ? ` and played ${did}` : ''}.`;
}
function taskOf(x: EndgameTask, named: boolean): Task {
  if (x.goal === 'J') return { key: x.ref, fen: x.fen, line: [], fixed: true };
  return { key: x.ref, fen: x.fen, line: [], play: { goal: x.goal, rule: x.rule, named, mate: x.family?.startsWith('mate-'), spar: x.page === 'convert' } };
}

export default function Drill({ page, refs }: { page: string; refs?: string[] }) {
  const p = endgamePage(page), named = p?.kind === 'families' && p.named, section = p?.section ?? 'endgame.wins';
  const accept = usePref('endgames.accept'), atMate = usePref('endgames.stopAtMate');
  const [got, take] = useRated(), [tally, setTally] = useState({ right: 0, not: 0 }), [end, setEnd] = useState(false);
  const now = useRef<EndgameTask | null>(null), had = useRef<string[]>([]), at = useRef(0), line = useRef<Promise<string[]>>(Promise.resolve([]));
  const [t, s] = useTrainer((task, a) => {
    const x = now.current;
    setTally((n) => (a.ok ? { ...n, right: n.right + 1 } : { ...n, not: n.not + 1 }));
    if (!x) return;
    const slow = accept === 'partial' && a.ok && x.goal === 'W' && !!x.best && isSlow(hisMoves(a), x.best);
    outbox.send('/tablebase/result', { ref: x.ref, page: x.page, goal: x.goal, ok: a.ok, score: slow ? 0.5 : undefined, how: a.how, moves: a.moves.join(' '), timeMs: a.timeMs, ts: Date.now() }, { ok: take(task.key) });
  });
  const { data, busy, error, next } = useNext<EndgameTask>(t, async () => {

    await sent();
    const q = new URLSearchParams({ page });
    if (refs) q.set('ref', refs[at.current]); else if (had.current.length) q.set('not', had.current.slice(-10).join(','));
    const x = await api<EndgameTask>(`/tablebase/next?${q}`, { signal: AbortSignal.timeout(30_000) });
    had.current.push(x.ref); now.current = x;
    if (x.goal === 'J') line.current = api<{ moves: string[] }>('/tablebase/line', { json: { start: x.fen, moves: [], goal: 'J', won: x.won, his: x.won === (x.side === x.strong), cap: x.won ? 60 : 10 } }).then((r) => r.moves).catch(() => []);
    return { data: x, task: taskOf(x, named) };
  });
  useEffect(next, [next]);
  const go = () => { if (refs && ++at.current >= refs.length) { t.clear(); setEnd(true); } else next(); };
  usePageBar(p?.label ?? 'Your endings');

  const say = async (won: boolean) => {
    const x = now.current;
    if (!x || t.get().phase !== 'solving') return;
    const ok = won === x.won, run = x.ref;
    const l = await Promise.race([line.current, new Promise<string[]>((r) => { window.setTimeout(() => r([]), 1_500); })]);
    if (now.current?.ref !== run) return;
    const said: Said = { tone: ok ? 'right' : 'wrong', title: `${ok ? 'Yes, it' : 'It'} is ${x.won ? 'won' : 'a draw'}`, body: x.rule ?? undefined };
    t.settle(ok, said, { line: l, play: 6 });
  };

  if (end) return <Page><EmptyState title="Done" body={`You played ${refs?.length === 1 ? 'it' : `all ${refs?.length}`} out.`} action={<ButtonLink to="/endgames">Other endings</ButtonLink>} /></Page>;
  if (error) {
    const more = refs && at.current + 1 < refs.length;
    return <Page><EmptyState title="No position came back" body={error} action={<Button onClick={more ? go : next}>{more ? 'The next one' : 'Try again'}</Button>} /></Page>;
  }
  const x = data, r = got[s.task?.key ?? ''], fam = familyById(x?.family), mine = fam ? familySection(fam.id) : x ? `endgame.${x.page}` : section;
  const done = s.phase === 'done', on = x && (x.goal === 'L' || x.goal === 'P') ? NEXT_GOAL[x.goal] : null, goal = s.task?.play?.goal ?? x?.goal;
  return (
    <TrainerView t={t} s={s} loading={busy ? 'Finding a position' : null} onNext={go} early noun="ending" ask="What is the plan here?"
      prompt={x ? promptOf(goal === x.goal ? x : { ...x, goal: goal! }) : ''} about={x && aboutOf(x, s.result !== null)}
      head={x && named && p.kind === 'families' && p.families.length > 1 && fam && <span className="ui-muted">{fam.label}</span>}
      answers={x?.goal === 'J' && s.phase === 'solving' ? (
        <>
          <Button variant="plain" onClick={() => { void say(true); }}>Won</Button>
          <Button variant="plain" onClick={() => { void say(false); }}>Drawn</Button>
        </>
      ) : undefined}
      noHint={x?.goal === 'J'}
      more={(
        <>
          {done && s.more === 'setup' && on && <Button variant="plain" onClick={() => t.goOn({ goal: on.goal, rule: familyById(on.family)!.rule })}>{on.label}</Button>}
          {done && s.more === 'mate' && atMate === 'ask' && <Button variant="plain" onClick={() => t.goOn()}>Play on to the mate</Button>}
        </>
      )}
      outcome={x && (
        <RatedLine section={mine} got={r} note={`Difficulty about ${x.rating}`}>
          {done && !!x.best && x.goal !== 'J' && x.goal !== 'M' && x.goal !== 'H' && (
            <p className="ui-muted">{x.goal === 'W' ? `With best play it takes about ${moves(x.best)}` : `The short way takes about ${moves(x.best)}`}.</p>
          )}
          {!named && fam && <p>This was <Link to={`/endgames/${fam.id}`}>{fam.label}</Link></p>}
        </RatedLine>
      )}
      source={x?.from?.game ? <p><Link to={atMove(x.from.game, x.from.ply ?? 1)!}>Open the game</Link></p> : undefined}
      foot={(
        <>
          {s.result === 'failed' && !done && x?.goal !== 'J' && s.frames.length > 1 && <p><Button variant="quiet" size="sm" onClick={() => t.tryAgain(true)}>Start over</Button></p>}
          <p className="kv">
            <span>Now <b>{tally.right}</b> right, <b>{tally.not}</b> not</span>
            {refs && refs.length > 1 && <span>{Math.min(at.current + 1, refs.length)} of {refs.length}</span>}
            {x && <span>{x.by === 'tables' ? 'Checked by the endgame tables' : 'Checked by Stockfish'}</span>}
          </p>
          {s.result === null && x?.goal !== 'J' && <p>A hint or the analysis board before the end counts as help.</p>}
        </>
      )}
    >
      <BarRating id={x && !p ? mine : section} named={!sectionById(section)?.to.endsWith(page)} />
    </TrainerView>
  );
}
