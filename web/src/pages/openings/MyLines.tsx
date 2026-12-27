import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { LinesView, Named, OpeningsStatus, Place, PlaceMove } from '../../../../shared/openings';
import Board from '../../components/Board';
import { api, errText } from '../../lib/api';
import { moveName, usePref, viewSide } from '../../lib/settings';
import { moveSound } from '../../lib/sound';
import { played } from '../../trainer/say';
import { useOver } from '../../trainer/useOver';
import { BarRating } from '../../ratings/SectionRating';
import { Button } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Row } from '../../ui/Row';
import { Moves, useStepKeys } from '../../ui/Moves';
import { Sheet } from '../../ui/Sheet';
import Spinner from '../../ui/Spinner';
import StepBar from '../../ui/StepBar';
import { TrainerLayout } from '../../ui/TrainerLayout';
import Analysis from '../Analysis';
import PawnLessons from '../courses/PawnLessons';
import { drillHref, framesOf, gamesText, names, pathText, pct, sideName, START_FEN, StatusNote, ucisOf, type Color } from './common';

const day = (ts: number): string => new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const cost = (loss: number | null): string => (loss !== null && loss >= 0.01 ? `costs ${pct(loss)} of your expected score` : '');

function noteOf(m: PlaceMove, line: boolean): string {
  const had = m.score === null ? '' : `you score ${pct(m.score)}`, loss = cost(m.loss);
  const parts = m.kind === 'masters' ? ['in master games, not against you yet']
    : m.kind === 'reply' ? [had, m.answer?.length ? `you answer ${names(m.answer)}` : '']
      : [m.kind === 'line' ? (m.own === 'choice' ? 'your line, you picked it' : m.own === 'import' ? 'your line, you added it' : 'your line') : m.kind === 'better' ? 'better' : line ? 'you played it too' : 'you play it', m.n ? had : m.kind === 'line' ? 'no games yet' : 'you never played it', loss];
  const text = parts.filter(Boolean).join(', ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}${m.name ? `. ${m.name}` : ''}`;
}

export default function MyLines({ color, tabs, status, again }: { color: Color; tabs: ReactNode; status: OpeningsStatus | null; again: () => void }) {
  const [params, setParams] = useSearchParams(), navigate = useNavigate(), withNames = usePref('openings.names');
  const m = params.get('m') ?? '', path = useMemo(() => m.split(/[,\s]+/).filter(Boolean), [m]);

  const far = useRef<string[]>([]);
  if (path.some((s, i) => far.current[i] !== s)) far.current = path;
  const way = far.current, frames = useMemo(() => framesOf(way), [way]), at = Math.min(path.length, frames.length - 1), here = frames[at];
  const [place, setPlace] = useState<Place | null>(null), [view, setView] = useState<LinesView | null>(null), [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<string | null>(null), [flip, setFlip] = useState(false), [sheet, setSheet] = useState<'add' | 'made' | null>(null), [pgn, setPgn] = useState('');
  const whole = useOver();

  const go = useCallback((to: readonly string[]) => {
    setMsg(null);
    setParams((old) => { const q = new URLSearchParams(old); if (to.length) q.set('m', to.join(',')); else q.delete('m'); return q; }, { replace: true });
  }, [setParams]);
  const step = useCallback((i: number) => { if (i > at) moveSound(frames[i]?.san); go(way.slice(0, i)); }, [at, frames, go, way]);
  useStepKeys(at, frames.length - 1, step, !sheet && !whole.over);

  const built = status?.built?.ts, run = useRef(0);
  const load = useCallback(async () => {
    const me = ++run.current;
    try {
      const p = await api<Place>(`/repertoire/place?color=${color}&m=${encodeURIComponent(path.join(','))}`);
      if (me === run.current) { setPlace(p); setFailed(null); }
    } catch (e) { if (me === run.current) setFailed(errText(e)); }
  }, [color, path]);
  useEffect(() => { void load(); }, [load, built]);
  const list = useCallback(() => api<LinesView>(`/repertoire/lines?color=${color}`).then(setView).catch(() => {  }), [color]);
  useEffect(() => { void list(); }, [list, built]);
  useEffect(() => { document.querySelector('.tr-keep:not([hidden]) .tl-panel')?.scrollTo(0, 0); }, [m]);

  const change = async (what: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null); setSheet(null);
    try { await what(); await Promise.all([load(), list()]); again(); setMsg(ok); } catch (e) { setMsg(`That did not work. ${errText(e)}`); } finally { setBusy(false); }
  };
  const choose = (fen: string, move: string | null, said: string) => change(() => api('/repertoire/choose', { json: { color, fen, move } }), said);
  const add = () => change(async () => { await api('/repertoire/import', { json: { color, pgn } }); setPgn(''); }, 'The line is one of yours now.');
  const build = () => change(() => api('/repertoire/build', { json: {} }), 'Your lines are new, from your games up to today.');
  const undo = () => change(() => api('/repertoire/undo', { json: {} }), 'The lines from before are back.');
  const onMove = (a: string, b: string, p?: string) => { const x = played(here.fen, a + b + (p ?? '')); if (x) go([...path, x.san]); };

  const now = place && place.path.join() === path.join() ? place : null, rows = (now?.moves ?? []).filter((x) => x.kind !== 'also' || x.n > 1), lines = rows.filter((x) => x.kind === 'line'), better = rows.find((x) => x.kind === 'better'), own = lines.find((x) => x.own === 'choice');
  const some = !!view && (view.positions > 0 || view.openings.length > 0 || view.added > 0);
  const shapes = useMemo(() => {
    if (!now?.mine) return [];
    return now.moves.filter((x) => x.kind === 'line' || x.kind === 'better').slice(0, 4).map((x) => ({ orig: x.move.slice(0, 2), dest: x.move.slice(2, 4), brush: x.kind === 'better' ? 'green' : 'blue' }));
  }, [now]);
  const analyse = () => { if (!whole.over) whole.open({ fen: START_FEN, line: ucisOf(way), side: null, at, orientation: viewSide(color, flip) }); };

  const opening = (o: Named, inside = false): ReactNode => (
    <div key={`${o.id}${inside}`} className={`op-row${inside ? ' op-part' : ''}`}>
      <Row onClick={() => go(o.path)} name={o.name} count={gamesText(o.n)}
        note={`You score ${pct(o.score)}${o.due ? `, ${o.due} due` : ''}${!inside && o.reply ? `. They play ${moveName(o.reply.san)} most, ${pct(o.reply.share)}` : ''}`} />
    </div>
  );
  return (
    <>
      {whole.over && <Analysis over={{ ...whole.over, onBack: whole.close, onNext: () => { whole.close(); navigate(drillHref({ color, m: path })); }, nextLabel: 'Drill from here', backLabel: 'Back to your lines' }} />}
      <div className="tr-keep" hidden={!!whole.over}>
        <TrainerLayout
          board={<Board fen={here.fen} orientation={viewSide(color, flip)} lastMove={here.last} movableColor={here.fen.split(' ')[1] === 'w' ? 'white' : 'black'} onMove={onMove} shapes={shapes} />}
          strip={<StepBar at={at} end={frames.length - 1} onGo={step} onFlip={() => setFlip((f) => !f)} />}
          actions={<>
            <Button onClick={() => navigate(drillHref({ color, m: path }))} disabled={!some}>{path.length ? 'Drill from here' : 'Drill'}</Button>
            <Button variant="plain" onClick={() => { setMsg(null); setSheet('add'); }} disabled={busy}>Add a line</Button>
            <Button variant="plain" onClick={analyse}>Analysis</Button>
          </>}
        >
          {tabs}
          <BarRating id={`openings.${color}`} />
          <StatusNote s={status} color={color} />
          {msg && <p role="status">{msg}</p>}
          {failed && <EmptyState title="This position could not be loaded" body={failed} action={<Button variant="plain" onClick={() => { void load(); }}>Try again</Button>} />}
          {!now && !failed && <Spinner label="Loading your lines" />}
          {path.length > 0 && <Moves sans={frames.slice(1).map((f) => f.san!)} at={at} onGo={step} />}
          {now && path.length > 0 && (
            <>
              <p className="ui-prompt">{withNames && now.name ? now.name : now.mine ? 'Your move' : 'Their move'}</p>
              {now.plan && <p>{moveName(path[path.length - 1])}: {moveName(now.plan)}</p>}
              {now.n > 0 && <p className="ui-muted">You were here in {gamesText(now.n)} and scored {pct(now.score!)}{now.expected !== null ? `. Your ratings said ${pct(now.expected)}` : ''}.</p>}
              {now.other && (
                <div className="ui-row op-ask">
                  <span>{moveName(now.other.san)} is not your line here{now.other.line.length ? `, you play ${names(now.other.line)}` : ''}.</span>
                  <Button variant="plain" size="sm" disabled={busy} onClick={() => { void choose(now.other!.fen, now.other!.move, `${now.other!.san} is your line now.`); }}>Play {moveName(now.other.san)} from now on</Button>
                </div>
              )}
            </>
          )}
          {now?.pick && (
            <div className="op-ask" role="group" aria-label="Pick your move">
              <p>{now.pick === 'costly' && lines[0]
                ? <>You mostly play {moveName(lines[0].san)}. It {cost(lines[0].loss) || 'costs too much'}{better ? `, ${moveName(better.san)} is better` : ''}. What do you want to play?</>
                : <>You play {names(lines.map((x) => x.san))} here. All of them are right until you pick one.</>}</p>
              <div className="ui-row">
                {[...lines, ...(better ? [better] : [])].map((x) => <Button key={x.move} variant="plain" size="sm" disabled={busy} onClick={() => { void choose(now.fen, x.move, `${x.san} is your line now.`); }}>{moveName(x.san)}</Button>)}
              </div>
            </div>
          )}
          {own && now && <div className="ui-row op-ask"><span>You picked {moveName(own.san)} yourself.</span><Button variant="quiet" size="sm" disabled={busy} onClick={() => { void choose(now.fen, null, 'Your games decide here again.'); }}>Go by my games again</Button></div>}
          {rows.length > 0 && (
            <>
              <h3>{now!.mine ? 'Your moves here' : 'What they play'}</h3>
              <div className="ui-rows">
                {rows.slice(0, 12).map((x) => (
                  <Row key={x.move} onClick={() => go([...path, x.san])} name={moveName(x.san)} note={noteOf(x, lines.length > 0)}
                    count={x.kind === 'masters' ? 'masters' : x.n ? `${gamesText(x.n)}${x.share !== null && x.share < 0.995 ? `, ${pct(x.share)}` : ''}` : ''} />
                ))}
              </div>
            </>
          )}
          {now && path.length > 0 && !rows.length && <p>None of your games went on from here.</p>}
          {now && !!now.masters?.moves.length && <p className="ui-muted">Master games here: {now.masters.moves.slice(0, 4).map((x) => `${moveName(x.san)} ${pct(x.share)}`).join(', ')}.</p>}
          {path.length > 1 && <PawnLessons url={`/courses/of-line?color=${color}&m=${encodeURIComponent(path.join(','))}`} title="The pawns of this line"
            back={{ to: `/openings?s=lines&color=${color}&m=${path.map(encodeURIComponent).join(',')}`, label: 'Back to your line' }} />}
          {path.length === 0 && view && (
            <>
              {view.pick.length > 0 && (
                <>
                  <h3>Moves that cost too much</h3>
                  <div className="ui-rows">
                    {view.pick.slice(0, 5).map((x) => (
                      <Row key={x.key} onClick={() => go(x.path)} name={`${moveName(x.san)}${x.better ? `, better ${moveName(x.better)}` : ''}`} count={gamesText(x.n)} note={pathText(x.path)} />
                    ))}
                  </div>
                  {view.pick.length > 5 && <p className="ui-muted">{view.pick.length - 5} more once these are settled.</p>}
                </>
              )}
              {view.openings.length > 0 && <h3>Your openings as {sideName(color)}</h3>}
              <div className="ui-rows">{view.openings.flatMap((o) => [opening(o), ...o.parts.slice(0, 6).map((p) => opening(p, true))])}</div>
              {some && <p className="kv"><span><b>{view.positions}</b> positions to know</span><span><b>{view.learned}</b> seen in the drill</span></p>}
              {!!status && status.games[color] >= status.need && <p className="ui-row ui-muted">{status.built ? `Made from your games on ${day(status.built.ts)}.` : ''}<Button variant="quiet" size="sm" onClick={() => setSheet('made')} disabled={busy}>How they are made</Button></p>}
              {!some && !!status && status.games[color] >= status.need && !!status.built && <EmptyState title="No lines yet" body="Add one yourself, or let them be made from your games." />}
            </>
          )}
          <Sheet open={sheet === 'add'} title={`Add a line as ${sideName(color)}`} onClose={() => setSheet(null)}>
            <p>Write or paste the moves from the start. Your own moves in it are asked in the drill, also where your games say something else.</p>
            <textarea className="op-pgn" rows={4} aria-label="The moves" value={pgn} onChange={(e) => setPgn(e.target.value)} placeholder={path.length ? pathText(path) : color === 'white' ? '1.e4 e5 2.Nc3 Nf6 3.f4' : '1.e4 c5 2.Nf3 Nc6 3.d4 cxd4'} />
            <div className="ui-row"><Button onClick={() => { void add(); }} disabled={busy || !pgn.trim()}>Add it</Button>{path.length > 0 && <Button variant="plain" onClick={() => setPgn(pathText(path))}>Use the moves on the board</Button>}</div>
          </Sheet>
          <Sheet open={sheet === 'made'} title="How your lines are made" onClose={() => setSheet(null)}>
            <p>They come from your last 1,500 rated rapid and blitz games: the move you play most in each position, if it does not cost too much. Your own picks and the lines you added stay. They are made again after every 50 new games.</p>
            {status?.built && <p>These are from {day(status.built.ts)}.</p>}
            {status?.hold && <p>You took the last ones back, so nothing is made by itself until you ask for it.</p>}
            <div className="ui-row">
              <Button onClick={() => { void build(); }} disabled={busy}>Make them now</Button>
              {status?.undo && <Button variant="plain" onClick={() => { void undo(); }} disabled={busy}>Undo the last time ({day(status.undo.ts)})</Button>}
            </div>
          </Sheet>
        </TrainerLayout>
      </div>
    </>
  );
}
