import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { lessonUrl } from '../../../../shared/courseModules';
import type { AheadId } from '../../../../shared/ahead';
import type { LessonShape, PlanSay, ReadSay, Say } from '../../../../shared/lessonShape';
import type { CourseGame } from '../../../../shared/types';
import Board from '../../components/Board';
import { judgeMove } from '../../lib/reviewApi';
import { moveName, pref, SPEED_MS } from '../../lib/settings';
import { sfx } from '../../lib/sound';
import { usePhone } from '../../lib/usePhone';
import { played, wrongSaid, type Said } from '../../trainer/say';
import { Button } from '../../ui/Button';
import { StepBar } from '../../ui/StepBar';
import { Segmented } from '../../ui/Tabs';
import { Verdict } from '../../ui/Verdict';
import StepSplit, { useInView } from './StepSplit';
import { behind, framesOf, marksOf, Says, sentence, ShowBoard, ShowStrip, START_FEN, typing, useShow } from './show';
import { keep, kept } from './kept';
import { askOf, useMine } from './MineStep';

type Side = 'white' | 'black';
const other = (s: Side): Side => (s === 'white' ? 'black' : 'white');
const Name = (s: Side) => (s === 'white' ? 'White' : 'Black');
const turn = (fen: string): Side => (fen.split(' ')[1] === 'b' ? 'black' : 'white');

const numbered = (sans: readonly string[]) => sans.map((s, i) => (i % 2 ? s : `${i / 2 + 1}.${s}`)).join(' ').replace(/O-(?=O)/g, 'O-\u2060');
export const count = (n: number) => n.toLocaleString('en-GB');
export interface ShapeProps { shape: LessonShape; title: string; children?: ReactNode }

function Squares({ side, onTap }: { side: Side; onTap: (square: string) => void }) {
  const files = side === 'white' ? 'abcdefgh' : 'hgfedcba', ranks = side === 'white' ? '87654321' : '12345678';
  return <div className="sh-tap">{[...ranks].flatMap((r) => [...files].map((f) => <button key={f + r} type="button" tabIndex={-1} aria-label={f + r} onClick={() => onTap(f + r)} />))}</div>;
}

function useTyped(on: boolean, tap: (sq: string) => void) {
  const press = useRef(tap); press.current = tap;
  useEffect(() => {
    if (!on) return;
    let file = '';
    const key = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || behind() || typing(e.target)) return;
      if (/^[a-h]$/i.test(e.key)) { file = e.key.toLowerCase(); return; }
      if (file && /^[1-8]$/.test(e.key)) press.current(file + e.key);
      file = '';
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [on]);
}
const TAP = (phone: boolean) => <p className="ui-muted">{phone ? 'Tap the square on the board.' : 'Click the square on the board, or type it.'}</p>;

export function PictureStep({ shape, title, onTried, seen = false, mine, children }: ShapeProps & { onTried: () => void;  seen?: boolean;  mine?: ReactNode }) {
  const p = shape.picture, [side, setSide] = useState<Side>(shape.side), phone = usePhone();
  const [open, setOpen] = useState(!p.ask || seen), [miss, setMiss] = useState<string | null>(null), [found, setFound] = useState(false);
  const b = useShow(p.fen, open ? p.show : null), [chosen, setChosen] = useState<number | null>(null), from = p.from ?? [];

  const asking = phone && !!miss && !open;
  const reveal = (hit: boolean) => { setFound(hit); setOpen(true); setMiss(null); b.put(p.show); onTried(); };
  const tap = (sq: string) => { if (p.ask!.squares.includes(sq)) { sfx.success(); reveal(true); } else { sfx.error(); setMiss(sq); onTried(); } };
  useTyped(!open, tap);
  const wrong = useInView(miss ?? '', '.ls-prompt');
  const choose = (i: number) => { const s = p.says[i]; const same = chosen === i; setChosen(same ? null : i); b.put(same ? p.show : s.show!); };

  const way = (i: number) => { const same = chosen === -1 - i && b.at === b.end; setChosen(same ? null : -1 - i); b.put(same ? p.show : { fen: START_FEN, line: from[i].line }); };
  return (
    <StepSplit look={{ fen: b.cur.fen, side }} controls={<ShowStrip b={b} onFlip={() => setSide(other(side))} />}
      board={open ? <ShowBoard b={b} side={side} /> : <><Board fen={p.fen} orientation={side} overlays={miss ? marksOf({ squares: [[miss, 'bad']] }) : undefined} /><Squares side={side} onTap={tap} /></>}>
      {!phone && <h2 className="sh-title">{title}</h2>}
      {!open && !asking && from[0] && <p className="ui-muted">{from[0].name}<br /><span className="mono">{moveName(numbered(from[0].line))}</span></p>}
      {!open && p.ask && <>
        <p className="ls-prompt">{p.ask.text}</p>
        <div ref={wrong}>{miss ? <Verdict tone="wrong" title={`Not ${miss}`}><p>{moveName(p.ask.miss.text)}</p></Verdict> : TAP(phone)}</div>
        <div><Button variant="plain" onClick={() => reveal(false)}>Show me</Button></div>
      </>}
      {open && <>
        {p.ask && found && <Verdict tone="right" title={`Yes, ${p.ask.squares.join(' or ')}`} />}
        <Says says={p.says} chosen={chosen} onChoose={choose} />
        {from.length > 0 && <div className="sh-from"><p className="ui-muted">{shape.opening ? 'The lines of this lesson' : 'How you get these pawns'}</p>
          <div className="ui-chips">{from.map((f, i) => <button key={f.name} type="button" className={`ui-chip${chosen === -1 - i ? ' selected' : ''}`} aria-pressed={chosen === -1 - i} onClick={() => way(i)}>{f.name}</button>)}</div></div>}
        {mine}
      </>}
      {children}
    </StepSplit>
  );
}

export function SaysStep({ fen, says, side: seen, title, show = null, children }: { fen: string; says: LessonShape['ideas']; side: Side; title: string; show?: LessonShape['picture']['show'] | null; children?: ReactNode }) {

  const first = says[0]?.show?.fen ? says[0].show : null;
  const [side, setSide] = useState(seen), b = useShow(fen, first ?? show), [chosen, setChosen] = useState<number | null>(first ? 0 : null);
  const choose = (i: number) => { const again = chosen === i && b.at === b.end && !says[i].show?.line?.length; setChosen(again ? null : i); b.put(again ? show : { ...says[i].show! }); };
  return (
    <StepSplit look={{ fen: b.cur.fen, side }} controls={<ShowStrip b={b} onFlip={() => setSide(other(side))} />} board={<ShowBoard b={b} side={side} />}>
      <h2 className="sh-title">{title}</h2>
      <Says says={says} chosen={chosen} onChoose={choose} />
      {children}
    </StepSplit>
  );
}

const COUNTED: Record<AheadId, string> = {
  queens: 'one side ahead by two pawns or more with the queens on', piece: 'one side a knight or a bishop up', exchange: 'one side the exchange up', pawn: 'one side a pawn up with at least two pieces each', rooks: 'one side a pawn up in a rook ending',
};
export function PlansStep({ shape, courseId, lessonId, children }: Omit<ShapeProps, 'title'> & { courseId: string; lessonId: string }) {
  const p = shape.plans, [side, setSide] = useState(shape.side), [who, setWho] = useState<Side>(shape.side);
  const b = useShow(p.fen, null), [chosen, setChosen] = useState<number | null>(null);
  const list: PlanSay[] = p[who];
  const turnTo = (s: Side) => { setWho(s); setChosen(null); b.put(null); };
  const base = p.score[who], { m } = useMine(courseId, lessonId, askOf(shape));

  const my = m && 'plans' in m ? m.plans?.[who] : null, mine = my && my.n >= 5 ? my : null;
  return (
    <StepSplit look={{ fen: b.cur.fen, side }} controls={<ShowStrip b={b} onFlip={() => setSide(other(side))} />} board={<ShowBoard b={b} side={side} />}>
      <div className="sh-who">
        <h2 className="sh-title">The plans</h2>
        <Segmented label="Whose plans" options={(['white', 'black'] as const).map((s) => ({ value: s, label: Name(s) }))} value={who} onChange={turnTo} />
        <span>{Name(who)} scores {Math.round(base * 100)}%</span>
      </div>
      <div className="sh-says">
        {list.map((x, i) => (
          <button key={who + i} type="button" className={`sh-say sh-plan${chosen === i ? ' on' : ''}`} aria-pressed={chosen === i} onClick={() => { setChosen(i); b.put({ ...x.show! }); }}>
            <strong>{moveName(x.name)}</strong><i aria-hidden="true">Play it</i>
            <span>{sentence(x.text)}</span>
            <small>{shape.ahead ? 'It came to this in' : 'Played in'} {Math.round(x.share * 100)}% of the games. {Name(who)} then scores {Math.round(x.score * 100)}%.{mine && <b>{shape.ahead ? `In your own: ${mine.times[i]} of ${mine.n}.` : mine.times[i] ? `You played it in ${mine.times[i]} of your ${mine.n}.` : `You never played it in your ${mine.n}.`}</b>}</small>
          </button>
        ))}
      </div>
      <p className="ui-muted">Counted in {count(p.games)} games of players of 2300 or more{p.colours && ', White and Black as on this board'}{shape.ahead && `, ${COUNTED[shape.ahead]}. ${Name(p.holder)} here stands for the side that was ahead`}. A plan can also score well because the position was already good.</p>
      {children}
    </StepSplit>
  );
}

export function ReadsStep({ reads, moves = false, courseId, lessonId, within, onTried }: { reads: readonly ReadSay[];  moves?: boolean; courseId: string; lessonId: string;  within: MutableRefObject<(() => boolean) | null>; onTried: () => void }) {
  const key = `reads.${lessonId}`, was = useMemo(() => kept<{ at: number; done: Record<number, boolean> }>(key), [key]);
  const [at, setAt] = useState(Math.min(was?.at ?? 0, reads.length - 1)), [done, setDone] = useState<Record<number, boolean>>(was?.done ?? {});
  useEffect(() => { keep(key, { at, done }); }, [key, at, done]);
  useEffect(() => { within.current = () => { if (at + 1 < reads.length) setAt(at + 1); return at + 1 < reads.length; }; return () => { within.current = null; }; }, [within, at, reads.length]);
  const solved = reads.filter((_, i) => done[i]).length, all = reads.every((_, i) => i in done);
  return <Read key={at} r={reads[at]} name={moves ? 'A move to know' : 'Read it'} at={at} of={reads.length} got={done[at]} left={all ? solved : null} here={{ courseId, lessonId }}
    onDone={(right) => { setDone((d) => ({ ...d, [at]: right })); onTried(); }} onGo={setAt} />;
}
function Read({ r, name, at, of, got, left, here, onDone, onGo }: { r: ReadSay; name: string; at: number; of: number;  got: boolean | undefined;  left: number | null; here: { courseId: string; lessonId: string }; onDone: (right: boolean) => void; onGo: (i: number) => void }) {
  const [side, setSide] = useState<Side>(r.side), phone = usePhone(), open = got !== undefined, [miss, setMiss] = useState<string | null>(null), tries = useRef(0);
  const first = r.says[0].show ?? null, b = useShow(r.fen, open ? first : null), [chosen, setChosen] = useState<number | null>(null);
  const reveal = (right: boolean) => { setMiss(null); b.put(first); onDone(right); };
  const tap = (sq: string) => { if (r.squares.includes(sq)) { sfx.success(); reveal(tries.current === 0); } else { sfx.error(); tries.current++; setMiss(sq); } };
  useTyped(!open, tap);

  const wrong = useInView(miss ?? '', '.ls-prompt'), told = useInView(open ? 'told' : '', '.ui-verdict');

  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.closest('main')?.scrollTo?.({ top: 0 }); }, []);
  const choose = (i: number) => { const again = chosen === i && b.at === b.end; setChosen(again ? null : i); b.put(again ? first : { ...r.says[i].show! }); };
  return (
    <StepSplit look={{ fen: b.cur.fen, side }} controls={<ShowStrip b={b} onFlip={() => setSide(other(side))} />}
      board={open ? <ShowBoard b={b} side={side} /> : <><Board fen={r.fen} orientation={side} overlays={miss ? marksOf({ squares: [[miss, 'bad']] }) : undefined} /><Squares side={side} onTap={tap} /></>}>
      <div className="ls-kicker" ref={top}>{name}, {at + 1} of {of}</div>
      {!open && <>
        <p className="ls-prompt">{sentence(r.ask)}</p>
        <div ref={wrong}>{miss ? <Verdict tone="wrong" title={`Not ${miss}`}><p>{moveName(r.miss.text)}</p></Verdict> : TAP(phone)}</div>
        <div><Button variant="plain" onClick={() => reveal(false)}>Show me</Button></div>
      </>}
      {open && <>
        <Verdict tone={got ? 'right' : undefined} title={`${got ? 'Yes, ' : 'It is '}${r.squares.join(' or ')}`} />
        <div ref={told}><Says says={r.says} chosen={chosen} onChoose={choose} /></div>
        {at > 0 && <div className="ls-actions"><Button variant="plain" onClick={() => onGo(at - 1)}>The one before</Button></div>}
        {left !== null && at + 1 === of && <p>You {name === 'Read it' ? 'read' : 'found'} {left === of ? `all ${of}` : `${left} of the ${of}`} at the first look.</p>}
        {r.lesson && <p><Link className="ls-link" to={lessonUrl(here.courseId, r.lesson)} state={{ back: { to: lessonUrl(here.courseId, here.lessonId), label: 'Back to reading' } }}>The lesson about these pawns: {moveName(r.title!)}</Link></p>}
      </>}
    </StepSplit>
  );
}

const PLAY_MS = 750;

export function ModelStep({ shape, game, children }: { shape: LessonShape; game: CourseGame; children?: ReactNode }) {
  const m = shape.model, frames = useMemo(() => framesOf(START_FEN, game.san), [game]);
  const [side, setSide] = useState<Side>(game.orientation === 'black' ? 'black' : 'white');

  const was = useMemo(() => kept<{ at: number; solved: number }>(`game.${game.id}`), [game.id]);
  const [at, setAt] = useState(Math.min(was?.at ?? m.start, frames.length - 1)), [solved, setSolved] = useState(Math.min(was?.solved ?? 0, m.stops.length)), [goTo, setGoTo] = useState<number | null>(null);
  const [try_, setTry] = useState<{ fen: string; last: [string, string]; san: string; said: Said;  no?: string } | null>(null), [busy, setBusy] = useState(false), [hit, setHit] = useState<string | null>(null);

  const [leftAt, setLeftAt] = useState(-1);
  const stop = m.stops[solved], last = frames.length - 1, ask = !!stop && at === stop.ply - 1 && goTo === null;
  useEffect(() => { keep(`game.${game.id}`, { at, solved }); }, [game.id, at, solved]);

  const run = useRef(0);
  useEffect(() => () => { run.current++; }, []);

  const wall = stop ? stop.ply - 1 : last;

  const cur = frames[at], b = useShow(cur.fen, null), [pick, setPick] = useState<{ at: number; text: string } | null>(null);
  const on = pick?.at === at && !try_ ? pick.text : null, aside = on !== null && b.end > 0, elsewhere = aside || (on !== null && !!b.show?.fen);
  const press = (s: Say) => { const again = on === s.text; setPick(again ? null : { at, text: s.text }); b.put(again ? null : s.show!.line ? { fen: s.show!.fen, line: s.show!.line } : { ...s.show }); };
  useEffect(() => { b.put(null); }, [at, b.put]);
  const talk = (says: readonly Say[]) => <Says says={says} chosen={says.findIndex((s) => s.text === on)} onChoose={(i) => press(says[i])} />;
  useEffect(() => {
    if (goTo === null) return;
    if (at >= goTo || (at !== leftAt && m.notes?.some((x) => x.ply === at))) { setGoTo(null); return; }
    const t = window.setTimeout(() => setAt((i) => i + 1), PLAY_MS + SPEED_MS[pref('board.speed')]);
    return () => window.clearTimeout(t);
  }, [goTo, at, leftAt, m.notes]);
  const go = useCallback((i: number) => { run.current++; setBusy(false); setGoTo(null); setTry(null); setAt(Math.max(0, Math.min(wall, i))); }, [wall]);
  useEffect(() => {
    if (aside) return;
    const key = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || behind() || typing(e.target)) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); go(at + 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [at, go, aside]);
  const note = m.notes?.find((x) => x.ply === at && at <= wall);
  const right = (said: string | null) => { run.current++; setTry(null); setHit(said); setSolved((n) => n + 1); setAt(stop!.ply); };
  const onMove = async (from: string, to: string, promo?: string) => {
    const now = frames[at], uci = from + to + (promo ?? ''), my = played(now.fen, uci), want = frames[at + 1];
    if (!my || busy) return;
    if (my.san === want.san) { sfx.success(); right(`Yes, ${want.san}`); return; }
    const mine = ++run.current;
    setBusy(true); setTry({ fen: my.fen, last: my.last, san: my.san, said: { title: `Checking ${my.san}` } });
    let said: Said, answer: ReturnType<typeof played> = null;
    try {
      const j = await judgeMove(now.fen, uci, { signal: AbortSignal.timeout(15_000) });
      said = j.unavailable ? { title: `${my.san} could not be checked` } : j.equivalent || j.verdict === 'playable'
        ? { tone: 'right', title: `${my.san} is good too`, body: 'The game went another way. Try to find that move, or see it.' } : wrongSaid(now.fen, my.san, j);
      if (said.tone === 'wrong' && j.reply?.length) answer = played(my.fen, j.reply[0]);
    } catch { said = { title: `${my.san} could not be checked` }; }
    if (mine !== run.current) return;
    if (said.tone === 'wrong') sfx.error();
    setBusy(false); setTry({ fen: my.fen, last: my.last, san: my.san, said, ...(said.tone === 'wrong' && { no: my.last[1] }) });

    if (answer) window.setTimeout(() => { if (mine === run.current) setTry({ fen: answer.fen, last: answer.last, san: answer.san, said }); }, 700);
  };
  const done = m.stops.slice(0, solved), told = [...done].reverse().find((s) => at >= s.ply);

  const here = (note ?? (told && at === told.ply ? { says: told.after } : null))?.says[0]?.show;
  const over = !stop && at === last;
  const row = useInView(goTo === null ? [solved, ask, try_?.said.title, note?.ply, over].join() : '', '.gv-head + *');
  return (
    <StepSplit look={{ fen: try_?.fen ?? (elsewhere ? b.cur.fen : cur.fen), side }}
      controls={aside ? <ShowStrip b={b} onFlip={() => setSide(other(side))} /> : <><StepBar at={at} end={wall} onGo={go} onFlip={() => setSide(other(side))} /><span className="gv-ply">{try_ ? moveName(try_.san) : at ? `${Math.ceil(at / 2)}${at % 2 ? '.' : '...'} ${moveName(cur.san!)}` : 'Start'}</span></>}
      board={elsewhere ? <ShowBoard b={b} side={side} /> : <Board fen={try_?.fen ?? cur.fen} lastMove={try_?.last ?? cur.last} orientation={side} movableColor={ask && !try_ ? turn(cur.fen) : 'none'} onMove={(a, b, p) => { void onMove(a, b, p); }}
        badge={try_ ? (try_.no ? { square: try_.no, mark: 'wrong' } : null) : hit && told && at === told.ply ? { square: cur.last![1], mark: 'right' } : null}
        overlays={on !== null ? b.marks : marksOf(here && !here.fen ? here : null)} />}>
      <div className="gv-head">
        <div className="ls-kicker">Master game</div>
        <div><strong>{game.white}</strong> v <strong>{game.black}</strong><span className="gv-result">{over || !stop ? game.result : ''}</span></div>
        <div className="gv-meta">{[game.event, game.date?.slice(0, 4)].filter(Boolean).join(', ')}</div>
      </div>
      {at === m.start && !solved && !try_ && talk(m.why)}
      {told && !ask && (!over || at === told.ply) && !note && <>
        <Verdict tone={hit && at === told.ply ? 'right' : undefined} title={hit && at === told.ply ? hit : `${Math.ceil(told.ply / 2)}${told.ply % 2 ? '.' : '...'} ${moveName(frames[told.ply].san!)}`} />
        {talk(told.after)}
      </>}
      {ask && !try_ && <p className="ls-prompt">{sentence(stop.ask)}</p>}
      {try_ && <Verdict tone={try_.said.tone} title={moveName(try_.said.title)}>{try_.said.body && <p>{moveName(try_.said.body)}</p>}</Verdict>}
      {note && talk(note.says)}
      {over && talk(m.end)}
      <div className="ls-actions" ref={row}>
        {try_ && !busy && <Button onClick={() => { run.current++; setTry(null); }}>Try again</Button>}
        {ask && <Button variant="plain" disabled={busy} onClick={() => { right(null); }}>Show the move</Button>}
        {!ask && !try_ && at < wall && (goTo === null
          ? <Button onClick={() => { setHit(null); setLeftAt(at); setGoTo(wall); }}>{stop ? (solved ? 'On to the next decision' : 'Play to the decision') : 'Play the rest'}</Button>
          : <Button variant="plain" onClick={() => { setAt(m.notes?.find((x) => x.ply > at && x.ply < goTo)?.ply ?? goTo); setGoTo(null); }}>Skip there</Button>)}
        {over && <Button variant="plain" onClick={() => { setHit(null); setLeftAt(-1); setSolved(0); go(m.start); }}>Play it again</Button>}
      </div>
      {children}
    </StepSplit>
  );
}
