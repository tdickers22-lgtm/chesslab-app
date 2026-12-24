import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Chess } from 'chess.js';
import Board from '../components/Board';
import { api, errText } from '../lib/api';
import { moveName, viewSide } from '../lib/settings';
import { BarRating, RatedLine, type Rated } from '../ratings/SectionRating';
import { outbox, sent } from '../trainer/browser';
import { Button, ButtonLink } from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { Moves, lineText, useStepKeys } from '../ui/Moves';
import { BarActions } from '../ui/Page';
import { Sheet } from '../ui/Sheet';
import Spinner from '../ui/Spinner';
import StepBar, { ToMove } from '../ui/StepBar';
import { Segmented, Tabs } from '../ui/Tabs';
import { TrainerLayout } from '../ui/TrainerLayout';
import { Verdict } from '../ui/Verdict';
import ProblemLines from './openings/ProblemLines';

type Color = 'white' | 'black';
const VIEWS = [
  { key: 'drill', label: 'Drill' }, { key: 'lines', label: 'My lines' },
  { key: 'problems', label: 'Problem lines' }, { key: 'left', label: 'Where you left' },
] as const;
type View = typeof VIEWS[number]['key'];

const START_FEN = new Chess().fen();

interface LineMove { san: string; uci: string; mine: boolean }
interface Line { moves: LineMove[]; plies: number }
interface TreeData {
  color: Color;
  lines: Line[];
  hisNodeCount: number;
  totalMoves: number;
  stats: { due: number; learned: number; total: number };
}
interface Drill {
  ref: string; cardId: number; fen: string; color: Color;
  line: string[]; expected: { uci: string; san: string };
  reply: { uci: string; san: string } | null; remaining: number;
}
interface DrillEmpty { empty: true; remaining: 0; totalDue: number }
interface Deviation {
  gameId: string; url: string; ply: number; fen: string;
  played: string; book: string; line: string[]; openingName: string | null;
  color: Color; endTime: number; count: number;
}

function framesFor(moves: LineMove[]): Array<{ fen: string; last?: [string, string] }> {
  const c = new Chess();
  const frames: Array<{ fen: string; last?: [string, string] }> = [{ fen: START_FEN }];
  for (const m of moves) {
    try { c.move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] || undefined }); } catch { break; }
    frames.push({ fen: c.fen(), last: [m.uci.slice(0, 2), m.uci.slice(2, 4)] });
  }
  return frames;
}

const COLORS: ReadonlyArray<{ value: Color; label: string }> = [{ value: 'white', label: 'White' }, { value: 'black', label: 'Black' }];

export default function Repertoire() {
  const [params, setParams] = useSearchParams();
  const color: Color = params.get('color') === 'black' ? 'black' : 'white';
  const view: View = VIEWS.find((v) => v.key === params.get('s'))?.key ?? 'drill';
  const linkTo = (v: View, c: Color) => {
    const q = new URLSearchParams();
    if (v !== 'drill') q.set('s', v);
    if (c === 'black') q.set('color', c);
    return `/openings${q.size ? `?${q}` : ''}`;
  };
  const setColor = (c: Color) => setParams((old) => { const q = new URLSearchParams(old); if (c === 'black') q.set('color', c); else q.delete('color'); return q; }, { replace: true });
  const tabs = <Tabs label="Openings" items={VIEWS.map((v) => ({ key: v.key, label: v.label, to: linkTo(v.key, color), active: v.key === view }))} />;

  return (
    <>
      {(view === 'drill' || view === 'lines') && <BarActions><Segmented value={color} options={COLORS} onChange={setColor} label="Your colour" /></BarActions>}
      {view === 'drill' && <DrillView key={color} color={color} tabs={tabs} linesLink={linkTo('lines', color)} />}
      {view === 'lines' && <LinesView key={color} color={color} tabs={tabs} />}
      {view === 'problems' && <ProblemLines tabs={tabs} />}
      {view === 'left' && <LeftView tabs={tabs} />}
    </>
  );
}

type Phase = 'loading' | 'ask' | 'right' | 'wrong' | 'empty' | 'error';

function DrillView({ color, tabs, linesLink }: { color: Color; tabs: ReactNode; linesLink: string }) {
  const [drill, setDrill] = useState<Drill | null>(null);
  const [empty, setEmpty] = useState<DrillEmpty | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [boardFen, setBoardFen] = useState(START_FEN);
  const [lastMove, setLastMove] = useState<[string, string] | undefined>();
  const [shapes, setShapes] = useState<{ orig: string; dest?: string; brush: string }[]>([]);
  const [resetKey, setResetKey] = useState(0);
  const [shown, setShown] = useState(false);
  const [flip, setFlip] = useState(false);
  const [session, setSession] = useState({ done: 0, right: 0 });

  const [got, setGot] = useState<Rated | undefined>(), visit = useRef(0);

  const chessRef = useRef(new Chess());
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  const after = (ms: number, fn: () => void) => { timers.current.push(setTimeout(fn, ms)); };

  const load = useCallback(async () => {
    clearTimers();
    setPhase('loading'); setShapes([]); setShown(false);
    const n = ++visit.current;
    try {
      await sent();
      const d = await api<Drill | DrillEmpty>(`/repertoire/drill?color=${color}`);
      if (n !== visit.current) return;
      setLastMove(undefined); setGot(undefined);
      if ('empty' in d) {
        setDrill(null); setEmpty(d); setPhase('empty'); setBoardFen(START_FEN);
        return;
      }
      setEmpty(null);
      setDrill(d);
      chessRef.current = new Chess(d.fen);
      setBoardFen(d.fen);
      setResetKey((k) => k + 1);
      setPhase('ask');
    } catch {
      setPhase('error');
    }
  }, [color]);

  useEffect(() => { load(); return clearTimers; }, [load]);

  const grade = useCallback((ref: string, correct: boolean) => {
    const n = visit.current;
    outbox.send('/repertoire/drill/result', { ref, correct, ts: Date.now() }, { ok: (r: Rated) => { if (n === visit.current) setGot(r); } });
  }, []);

  const onMove = useCallback((from: string, to: string, promotion?: string) => {
    if (!drill || phase !== 'ask') return;
    const uci = from + to + (promotion ?? '');
    const exp = drill.expected.uci;
    const isRight = uci === exp || uci === exp + 'q' || (exp.length === 5 && uci === exp.slice(0, 4));

    if (isRight) {

      try { chessRef.current.move({ from, to, promotion }); } catch {  }
      setBoardFen(chessRef.current.fen());
      setLastMove([from, to]);
      setShapes([]);
      setPhase('right');
      setSession((s) => ({ done: s.done + 1, right: s.right + 1 }));
      grade(drill.ref, true);
      if (drill.reply) {
        const r = drill.reply;
        after(650, () => {
          try { chessRef.current.move({ from: r.uci.slice(0, 2), to: r.uci.slice(2, 4), promotion: r.uci[4] || undefined }); } catch {  }
          setBoardFen(chessRef.current.fen());
          setLastMove([r.uci.slice(0, 2), r.uci.slice(2, 4)]);
        });
      }
      after(drill.reply ? 1500 : 1000, load);
    } else {

      setShapes([
        { orig: exp.slice(0, 2), dest: exp.slice(2, 4), brush: 'green' },
        { orig: from, dest: to, brush: 'red' },
      ]);
      setLastMove(undefined);
      setBoardFen(drill.fen);
      setResetKey((k) => k + 1);
      setPhase('wrong');
      setSession((s) => ({ done: s.done + 1, right: s.right }));
      grade(drill.ref, false);
    }
  }, [drill, phase, grade, load]);

  const reveal = useCallback(() => {
    if (!drill || phase !== 'ask') return;
    const exp = drill.expected.uci;
    setShapes([{ orig: exp.slice(0, 2), dest: exp.slice(2, 4), brush: 'green' }]);
    setShown(true);
    setPhase('wrong');
    setSession((s) => ({ done: s.done + 1, right: s.right }));
    grade(drill.ref, false);
  }, [drill, phase, grade]);

  const actions = phase === 'ask' ? <Button variant="plain" onClick={reveal}>Show the move</Button>
    : phase === 'wrong' ? <Button className="end" onClick={load}>Next</Button>
      : phase === 'empty' || phase === 'error' ? <Button variant="plain" onClick={load}>Look again</Button>
        : null;

  return (
    <TrainerLayout
      board={<Board key={resetKey} fen={boardFen} orientation={viewSide(color, flip)} lastMove={lastMove} movableColor={phase === 'ask' ? color : 'none'} onMove={onMove} shapes={shapes} />}
      strip={<StepBar onFlip={() => setFlip((f) => !f)} />}
      actions={actions ?? <span />}
    >
      <BarRating id={`openings.${color}`} />
      {tabs}
      {phase === 'loading' && !drill && <Spinner label="Loading" />}
      {phase === 'error' && <EmptyState title="The next position could not be loaded" body="Look again in a moment." />}
      {phase === 'empty' && empty && (
        <EmptyState
          title={`Nothing due as ${color === 'white' ? 'White' : 'Black'}`}
          body={empty.totalDue > 0
            ? `${empty.totalDue} ${empty.totalDue === 1 ? 'position is' : 'positions are'} due with the other colour.`
            : 'Each position comes back when it is time to see it again. You can add lines in My lines.'}
          action={empty.totalDue > 0 ? undefined : <ButtonLink variant="plain" to={linesLink}>My lines</ButtonLink>}
        />
      )}
      {drill && phase !== 'empty' && phase !== 'error' && (
        <>
          <ToMove side={drill.color} />
          <p className="ui-prompt">Play your move.</p>
          <p>{drill.line.length ? lineText(drill.line) : 'From the start of the game.'}</p>
          {phase === 'right' && <Verdict tone="right" title={`Right. ${moveName(drill.expected.san)}`}>{drill.reply && <p>The reply is {moveName(drill.reply.san)}.</p>}</Verdict>}
          {phase === 'wrong' && <Verdict tone={shown ? undefined : 'wrong'} title={`${shown ? '' : 'Not your line. '}Your move here is ${moveName(drill.expected.san)}`}><p>You see this position again soon.</p></Verdict>}
          {(phase === 'right' || phase === 'wrong') && <RatedLine section={`openings.${color}`} got={got} />}
          <div className="tl-foot">
            <div className="kv">
              <span><b>{drill.remaining}</b> due</span>
              {session.done > 0 && <span><b>{session.right}</b> of <b>{session.done}</b> right so far</span>}
            </div>
          </div>
        </>
      )}
    </TrainerLayout>
  );
}

function LinesView({ color, tabs }: { color: Color; tabs: ReactNode }) {
  const [tree, setTree] = useState<TreeData | null>(null);
  const [selected, setSelected] = useState(0);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [pgn, setPgn] = useState('');
  const [search, setSearch] = useState('');
  const [sheet, setSheet] = useState<'add' | 'build' | null>(null);
  const [flip, setFlip] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setTree(await api<TreeData>(`/repertoire?color=${color}`));
      setSelected(0); setStep(0);
    } catch (e) { setMsg(`Your lines could not be loaded: ${errText(e)}`); }
  }, [color]);
  useEffect(() => { refresh(); }, [refresh]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (tree?.lines ?? []).map((l, i) => ({ l, i })).filter(({ l }) => !q || lineText(l.moves.map((m) => m.san)).toLowerCase().includes(q) || l.moves.some((m) => m.san.toLowerCase().includes(q)));
  }, [tree, search]);

  const line = tree?.lines[selected];
  const frames = useMemo(() => framesFor(line?.moves ?? []), [line]);
  const end = frames.length - 1;
  const at = Math.min(step, end);
  useStepKeys(at, end, setStep, !sheet);

  const seed = async () => {
    setSheet(null); setBusy(true); setMsg(null);
    try {
      const s = (await api<any>('/repertoire/seed', { json: { color } })).seeded[color];
      setMsg(`${s.hisNodes} of your moves, from ${s.gamesUsed} games you won.`);
      await refresh();
    } catch (e) { setMsg(`That did not work: ${errText(e)}`); } finally { setBusy(false); }
  };
  const importPgn = async () => {
    if (!pgn.trim()) return;
    setBusy(true); setMsg(null);
    try {
      const r = await api<any>('/repertoire/import', { json: { color, pgn } });
      setMsg(r.added ? `Added. ${r.added} ${r.added === 1 ? 'move is' : 'moves are'} new.` : 'You had this line already.');
      setPgn(''); setSheet(null);
      await refresh();
    } catch (e) { setMsg(`That line could not be added: ${errText(e)}`); setSheet(null); } finally { setBusy(false); }
  };

  return (
    <TrainerLayout
      board={<Board fen={frames[at].fen} orientation={viewSide(color, flip)} lastMove={frames[at].last} movableColor="none" />}
      strip={<StepBar at={at} end={end} onGo={setStep} onFlip={() => setFlip((f) => !f)} />}
      actions={<>
        <Button variant="plain" onClick={() => setSheet('add')} disabled={busy}>Add a line</Button>
        <Button variant="quiet" onClick={() => setSheet('build')} disabled={busy}>{busy ? 'Working' : 'Build from my wins'}</Button>
      </>}
    >
      {tabs}
      {msg && <p role="status">{msg}</p>}
      {!tree && !msg && <Spinner label="Loading your lines" />}
      {tree && tree.lines.length === 0 && <EmptyState title={`No lines as ${color === 'white' ? 'White' : 'Black'} yet`} body="Build them from the games you won, or add one yourself." />}
      {tree && tree.lines.length > 0 && (
        <>
          {line && <Moves sans={line.moves.map((m) => m.san)} at={at} onGo={setStep} />}
          <div className="kv">
            <span><b>{tree.lines.length}</b> lines</span><span><b>{tree.stats.total}</b> positions</span>
            <span><b>{tree.stats.learned}</b> learned</span><span><b>{tree.stats.due}</b> due</span>
          </div>
          <input className="settings-find" type="search" placeholder="Find a line by its moves" aria-label="Find a line by its moves" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="ui-rows">
            {filtered.map(({ l, i }) => (
              <button key={i} type="button" className={`ui-rowlink moves${i === selected ? ' sel' : ''}`} aria-pressed={i === selected} onClick={() => { setSelected(i); setStep(l.moves.length); }}>
                <span className="name">{lineText(l.moves.map((m) => m.san))}</span>
              </button>
            ))}
            {filtered.length === 0 && <p>No line has these moves.</p>}
          </div>
        </>
      )}
      <Sheet open={sheet === 'add'} title={`Add a line as ${color === 'white' ? 'White' : 'Black'}`} onClose={() => setSheet(null)}>
          <p>Paste the moves, as in a PGN.</p>
          <textarea rows={4} aria-label="The moves" value={pgn} onChange={(e) => setPgn(e.target.value)} placeholder={color === 'white' ? '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4' : '1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Bf5'} style={{ width: '100%' }} />
          <div className="ui-row"><Button onClick={importPgn} disabled={busy || !pgn.trim()}>Add it</Button></div>
        </Sheet>
      <Sheet open={sheet === 'build'} title="Build from my wins" onClose={() => setSheet(null)}>
          <p>This makes your {color === 'white' ? 'White' : 'Black'} lines again from the games you won. Lines you added yourself stay.</p>
          <div className="ui-row"><Button onClick={seed} disabled={busy}>Build</Button><Button variant="quiet" onClick={() => setSheet(null)}>Cancel</Button></div>
        </Sheet>
    </TrainerLayout>
  );
}

function LeftView({ tabs }: { tabs: ReactNode }) {
  const [devs, setDevs] = useState<Deviation[] | null>(null);
  const [scanned, setScanned] = useState(0);
  const [failed, setFailed] = useState(false);
  const [sel, setSel] = useState(0);
  const [flip, setFlip] = useState(false);

  useEffect(() => {
    api<{ deviations: Deviation[]; scanned: number }>('/repertoire/deviations?limit=40')
      .then((r) => { setDevs(r.deviations); setScanned(r.scanned); })
      .catch(() => { setDevs([]); setFailed(true); });
  }, []);

  const d = devs?.[sel];
  const shapes = useMemo(() => {
    if (!d) return [];
    const arrow = (san: string, brush: string) => { try { const m = new Chess(d.fen).move(san); return [{ orig: m.from as string, dest: m.to as string, brush }]; } catch { return []; } };
    return [...arrow(d.book, 'green'), ...arrow(d.played, 'red')];
  }, [d]);

  return (
    <TrainerLayout
      board={<Board fen={d?.fen ?? START_FEN} orientation={viewSide(d?.color ?? 'white', flip)} movableColor="none" shapes={shapes} />}
      strip={<StepBar onFlip={() => setFlip((f) => !f)} />}
      actions={<>
        <Button variant="plain" disabled={!sel} onClick={() => setSel(sel - 1)}>Back</Button>
        <Button className="end" disabled={!devs || sel >= devs.length - 1} onClick={() => setSel(sel + 1)}>Next</Button>
      </>}
    >
      {tabs}
      {!devs && <Spinner label="Reading your games" />}
      {failed && <EmptyState title="Your games could not be read" body="Try again in a moment." />}
      {!failed && devs?.length === 0 && <EmptyState title="You kept to your lines" body={scanned ? `Your last ${scanned} rapid and blitz games follow your lines, or you have no lines yet.` : 'There are no games to compare yet.'} />}
      {d && (
        <>
          <ToMove side={d.color} />
          <Verdict title={`You played ${moveName(d.played)}. Your line has ${moveName(d.book)}.`}>
            <p>{d.line.length ? lineText(d.line) : 'From the start of the game.'}</p>
            <p>{d.count > 1 ? `It happened in ${d.count} games. ` : ''}<a href={d.url} target="_blank" rel="noreferrer">The latest game on chess.com</a></p>
          </Verdict>
          <p className="ui-muted">From your last {scanned} rapid and blitz games.</p>
          <div className="ui-rows">
            {devs!.map((x, i) => (
              <button key={i} type="button" className={`ui-rowlink${i === sel ? ' sel' : ''}`} aria-pressed={i === sel} onClick={() => setSel(i)}>
                <span className="name">{moveName(x.played)} instead of {moveName(x.book)}</span>
                <span className="count">{x.count > 1 ? `${x.count} games` : '1 game'}</span>
                <span className="note">As {x.color === 'white' ? 'White' : 'Black'}, move {Math.ceil(x.ply / 2)}{x.openingName ? `, ${x.openingName.replace(/\s*[–—]\s*/g, ', ')}` : ''}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </TrainerLayout>
  );
}
