import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { DrillCard, NoDrill, OpeningsStatus } from '../../../../shared/openings';
import { openingSection } from '../../../../shared/ratings';
import type { PlayAnswer } from '../../../../shared/endgames';
import { api, errText } from '../../lib/api';
import { moveName, usePref } from '../../lib/settings';
import { BarRating, RatedLine, useRated } from '../../ratings/SectionRating';
import { outbox, sent, useTrainer } from '../../trainer/browser';
import { played } from '../../trainer/say';
import type { Task } from '../../trainer/trainer';
import TrainerView from '../../trainer/TrainerView';
import { Button, ButtonLink } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { TrainerLayout } from '../../ui/TrainerLayout';
import Board from '../../components/Board';
import { bottomSide } from '../../lib/settings';
import { useNext } from '../puzzles/useNext';
import { busyLines, drillHref, gamesText, linesHref, names, pathText, pct, sideName, START_FEN, StatusNote, type Color } from './common';

const LATER = 3, MOVES = 10;
const inDays = (ts: number): string => {
  const d = Math.round((new Date(ts).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  return d <= 0 ? 'later today' : d === 1 ? 'tomorrow' : `in ${d} days`;
};
const lineName = (line: string): string => line.split('.').map((x) => x.replace(/_/g, ' ')).join(', ');
const taskOf = (x: DrillCard): Task => ({ key: x.ref, fen: x.setup?.fen ?? x.fen, setup: x.setup?.move, line: [x.moves[0].move], own: { also: x.moves.slice(1).map((m) => m.move) } });

export default function Drill({ color, line, from, tabs, side, status }: { color?: Color; line?: string; from: string[]; tabs: ReactNode; side: ReactNode; status: OpeningsStatus | null }) {
  const withNames = usePref('openings.names'), goOn = usePref('openings.playOn');
  const [got, take] = useRated(), [tally, setTally] = useState({ right: 0, not: 0 }), [extra, setExtra] = useState(!!line || from.length > 0);
  const now = useRef<DrillCard | null>(null), sit = useRef({ n: 0, seen: [] as string[], missed: new Map<string, number>() });

  const lead = useRef<{ start: string; first: string } | null>(null), [on, setOn] = useState<null | 'wait' | 'on' | 'down'>(null), [mine, setMine] = useState<null | 'busy' | 'done' | 'failed'>(null);
  const ask = <T,>(body: object) => api<T>('/repertoire/play', { json: { start: lead.current!.start, ...body }, signal: AbortSignal.timeout(30_000) });
  const [t, s] = useTrainer((task, a) => {
    const x = now.current;
    if (!x || task.play) return;
    setTally((n) => (a.ok ? { ...n, right: n.right + 1 } : { ...n, not: n.not + 1 }));
    if (!a.ok) sit.current.missed.set(x.ref, sit.current.n);
    outbox.send('/repertoire/drill/result', { ref: x.ref, correct: a.ok, timeMs: a.timeMs, ts: Date.now() }, { ok: take(task.key) });
  }, {
    play: (q) => ask<PlayAnswer>({ moves: [lead.current!.first, ...q.moves], uci: q.uci }),
    line: async (q) => (await ask<{ moves: string[] }>({ moves: [lead.current!.first, ...q.moves], line: true })).moves,
  });
  const { data, busy, error, next } = useNext<DrillCard | NoDrill>(t, async () => {

    await sent();
    const me = sit.current, get = (again: string[]) => api<DrillCard | NoDrill>('/repertoire/drill', { json: { color, line, m: from, after: now.current?.ref, seen: me.seen.filter((r) => !again.includes(r)), again, extra }, signal: AbortSignal.timeout(30_000) });
    let x = await get([...me.missed].filter(([, k]) => me.n - k >= LATER).map(([r]) => r));
    if ('empty' in x && me.missed.size) x = await get([...me.missed.keys()]);
    setOn(null); setMine(null);
    if ('empty' in x) { now.current = null; return { data: x, task: { key: 'none', fen: START_FEN, line: [], fixed: true } }; }
    me.n++; me.missed.delete(x.ref); me.seen = [...me.seen.filter((r) => r !== (x as DrillCard).ref), x.ref];
    now.current = x;
    return { data: x, task: taskOf(x) };
  });
  useEffect(next, [next, extra]);

  const waits = !!data && 'empty' in data && !data.due && !data.soon && !!status?.built, dueNow = status ? (color ? status.due[color] : status.due.white + status.due.black) : 0;
  useEffect(() => { if (waits && dueNow > 0) next(); }, [waits, dueNow, next]);

  const playOn = useCallback(async () => {
    const f = t.get().frames, tip = f[f.length - 1];
    lead.current = { start: tip.fen, first: '' };
    setOn('wait');
    try {
      const a = await ask<PlayAnswer>({ moves: [] });
      if (lead.current?.start !== tip.fen || !a.reply || !played(tip.fen, a.reply)) throw new Error('no reply');
      lead.current.first = a.reply;
      setOn('on');
      t.load({ key: `on.${t.get().task?.key}`, fen: tip.fen, setup: a.reply, line: [], play: { goal: 'H', named: true } });
    } catch { setOn((v) => (v === 'wait' ? 'down' : v)); }
  }, [t]);

  const adopt = async (fen: string, move: string) => {
    if (!data || 'empty' in data) return;
    setMine('busy');
    try { await api('/repertoire/choose', { json: { color: data.color, fen, move } }); setMine('done'); } catch { setMine('failed'); }
  };

  const section = line && color ? `openings.${color}.${line}` : color ? openingSection(color) : 'openings';
  const only = line || from.length ? (
    <p className="ui-muted">Only {line ? lineName(line) : `after ${pathText(from)}`}{color ? ` as ${sideName(color)}` : ''}. <Link to={drillHref({ color })}>All of them</Link></p>
  ) : null;
  const top = <>{tabs}<BarRating id={section} />{only}</>;

  if (error || (data && 'empty' in data)) {
    const none = data && 'empty' in data ? data : null, cards = status ? status.lines.white + status.lines.black : 0;
    const few = status && !cards, had = tally.right + tally.not > 0, bare = extra && !had, first = waits && !!status && busyLines(status);
    return (
      <TrainerLayout board={<Board fen={START_FEN} orientation={bottomSide(color ?? 'white')} movableColor="none" />} strip={null}
        actions={error ? <Button variant="plain" onClick={next}>Try again</Button> : cards && !bare && !first ? <Button variant="plain" onClick={() => { sit.current.seen = []; if (extra) next(); else setExtra(true); }}>Practise anyway</Button> : few ? <ButtonLink variant="plain" to={linesHref(color ?? 'white')}>Add a line yourself</ButtonLink> : null}>
        {top}
        {side}
        <StatusNote s={status} color={color} />
        {error ? <EmptyState title="The next position could not be loaded" body={error} /> : !few && (
          <EmptyState title={first ? 'No positions to drill yet' : bare ? 'Nothing to drill here' : extra ? 'That was all of them' : had ? 'Done for today' : 'Nothing is due'}
            body={<>
              {first ? 'Stockfish looks at your moves first, the ones you play most before the others. ' : bare ? 'None of your lines goes on from here. ' : ''}
              {none!.due > 0 && (color || line || from.length) ? `${none!.due} ${none!.due === 1 ? 'position is' : 'positions are'} due in your other openings. ` : ''}
              {none!.soon && !bare ? `The next one comes back ${inDays(none!.soon)}. ` : ''}
              {extra || first ? '' : 'Practise anyway shows the ones you meet most. It moves no rating.'}
            </>}
            action={none!.due > 0 && (color || line || from.length) ? <ButtonLink to="/openings">Drill those</ButtonLink> : <ButtonLink variant="plain" to={linesHref(color ?? 'white')}>My lines</ButtonLink>} />
        )}
      </TrainerLayout>
    );
  }
  const x = data as DrillCard | null, r = got[s.task?.key ?? ''], done = s.phase === 'done', at = s.task?.setup && s.frames.length > 1 ? s.frames[1].fen : s.task?.fen;
  const right = x?.moves.map((m) => m.san) ?? [], stat = x?.stats.filter((m) => right.includes(m.san)) ?? [], costly = stat.find((m) => m.costly);
  const tried = s.result === 'other' && s.side && s.side.frames[0]?.last && at ? `${s.side.frames[0].last[0]}${s.side.frames[0].last[1]}` : null, his = Math.ceil((s.frames.length - 2) / 2);
  return (
    <TrainerView t={t} s={s} loading={busy ? (data ? 'Finding a position' : 'Reading your games') : on === 'wait' ? 'Stockfish looks for a move' : null} onNext={next} noun="line" verb={on === 'on' || !s.again ? null : 'Right'} ask="What is the plan here?"
      autoNext={x && !(x.last && goOn) && on === null ? 2 : 0}
      prompt={on === 'on' ? 'Play on. Ten moves against Stockfish at your level.' : 'Play your move.'}
      about={x && (on === 'on' ? 'Nothing of this is rated.' : <>{withNames && x.name ? `${x.name}. ` : ''}{pathText(x.path)}</>)}
      more={x && done && on !== 'on' && x.last && goOn && <Button variant="plain" onClick={() => { void playOn(); }}>Play on for {MOVES} moves</Button>}
      outcome={x && (on === 'on' ? undefined : (
        <RatedLine section={x.section} got={r} note={x.extra ? 'Not due today, your ratings stay' : undefined}>
          {tried && mine !== 'done' && <p><Button variant="plain" size="sm" disabled={mine === 'busy'} onClick={() => { void adopt(at!, tried); }}>Play {moveName(s.side!.frames[0].san!)} from now on</Button></p>}
          {mine === 'done' && <p role="status">{moveName(s.side?.frames[0].san ?? '')} is your line now.</p>}
          {mine === 'failed' && <p role="status">That did not work. Try again.</p>}
          {done && x.plan && <p>{moveName(x.plan)}</p>}
          {done && stat.length > 0 && <p>{stat.map((m) => `You played ${moveName(m.san)} in ${m.n} of ${gamesText(x.n)} here${m.score === null ? '' : ` and scored ${pct(m.score)}`}`).join('. ')}.{x.after.length > 0 && ` They answer ${x.after.slice(0, 2).map((a) => `${moveName(a.san)} (${pct(a.share)})`).join(' or ')}.`}</p>}
          {done && costly && <p>{moveName(costly.san)} costs a little too much. <Link to={linesHref(x.color, x.path)}>See the better move</Link></p>}
          {on === 'down' && <p role="status">Stockfish does not answer. Try again in a moment.</p>}
        </RatedLine>
      ))}
      source={x && on !== 'on' && <p><Link to={linesHref(x.color, x.path)}>Open this position in My lines</Link></p>}
      foot={x && (on === 'on' ? <p>Move {Math.min(MOVES, Math.max(1, his + (done ? 0 : 1)))} of {MOVES}</p> : (
        <>
          <p className="kv">
            {!x.extra && <span><b>{x.left}</b> due</span>}
            <span>Now <b>{tally.right}</b> right, <b>{tally.not}</b> not</span>
            {right.length > 1 && done && <span>{names(right)}: each of them is right until you pick one</span>}
          </p>
          {side}
          <StatusNote s={status} color={color} />
        </>
      ))}
    >
      {top}
    </TrainerView>
  );
}
