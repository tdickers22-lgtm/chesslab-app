import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Chess } from 'chess.js';
import Board from '../../components/Board';
import { api, errText } from '../../lib/api';
import { moveName, viewSide } from '../../lib/settings';
import { moveSound } from '../../lib/sound';
import { Button } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Moves, lineText, useStepKeys } from '../../ui/Moves';
import Spinner from '../../ui/Spinner';
import StepBar from '../../ui/StepBar';
import { Segmented } from '../../ui/Tabs';
import { TrainerLayout } from '../../ui/TrainerLayout';
import { Verdict } from '../../ui/Verdict';

const START_FEN = new Chess().fen();

interface TroubleExample { fen: string; ply: number; played: string; best: string; severity: string; esLoss: number; allowedMate?: boolean }
interface TroubleSpot { opening: string; moveFrom: number; moveTo: number; count: number; blunders: number; avgEsLoss: number; example: TroubleExample }
interface LineNote { ply: number; san: string; why: string }
interface StudyLine { name: string; sans: string[]; notes: LineNote[] }
interface SystemReport {
  id: string; label: string; title: string; userColor: 'white' | 'black'; plan: string;
  record: { n: number; w: number; l: number; d: number; scorePct: number };
  analyzed: number; avgAccuracy: number | null;
  firstDrops: { dropped: number; medianDropMove: number | null; byMove: Array<{ label: string; n: number }> };
  troubleSpots: TroubleSpot[];
  lines: StudyLine[]; keyPositions: number; enrolled: number; sparArmed: boolean;
}
interface Report { systems: SystemReport[]; armed: string | null }

function framesFor(sans: string[]): Array<{ fen: string; last?: [string, string]; san?: string }> {
  const c = new Chess();
  const frames: Array<{ fen: string; last?: [string, string]; san?: string }> = [{ fen: START_FEN }];
  for (const san of sans) {
    try {
      const m = c.move(san);
      frames.push({ fen: c.fen(), last: [m.from, m.to], san: m.san });
    } catch { break; }
  }
  return frames;
}

function sanSquares(fen: string, san: string): [string, string] | null {
  try { const m = new Chess(fen).move(san); return [m.from, m.to]; } catch { return null; }
}

const dedash = (s: string) => s.replace(/\s*[–—]\s*/g, ', ');

function SystemView({ sys, onRefresh, top }: { sys: SystemReport; onRefresh: () => Promise<void>; top: ReactNode }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [lineIdx, setLineIdx] = useState(0);
  const [step, setStep] = useState(0);
  const [spot, setSpot] = useState<TroubleSpot | null>(null);

  const line = sys.lines[Math.min(lineIdx, sys.lines.length - 1)];
  const frames = useMemo(() => framesFor(line?.sans ?? []), [line]);
  const maxStep = frames.length - 1;
  const at = Math.min(step, maxStep);
  const frame = frames[at];
  const note = at > 0 ? line?.notes.find((n) => n.ply === at - 1) ?? null : null;
  const nextNote = line?.notes.find((n) => n.ply === at) ?? null;

  const goto = useCallback((next: number) => {
    setSpot(null);
    const to = Math.max(0, Math.min(maxStep, next));
    if (to > at) moveSound(frames[to]?.san);
    setStep(to);
  }, [at, maxStep, frames]);

  const enroll = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ added: number; enrolled: number; total: number }>('/nemesis/enroll', { json: { system: sys.id } });
      setMsg(r.added > 0 ? `Added ${r.added} positions. They come up in your drill.` : `All ${r.total} positions are in your drill already.`);
      await onRefresh();
    } catch (e) { setMsg(`They could not be added: ${errText(e)}`); } finally { setBusy(false); }
  };
  const spar = async () => {
    setBusy(true); setMsg(null);
    try {
      await api('/nemesis/spar', { json: { system: sys.id } });
      navigate('/play/spar');
    } catch (e) { setMsg(`The game could not be set up: ${errText(e)}`); setBusy(false); }
  };
  const disarm = async () => {
    setBusy(true); setMsg(null);
    try { await api('/nemesis/spar', { json: { system: 'none' } }); await onRefresh(); } catch (e) { setMsg(`It could not be cancelled: ${errText(e)}`); } finally { setBusy(false); }
  };

  useStepKeys(at, maxStep, goto);
  const [flip, setFlip] = useState(false);

  const spotShapes = useMemo(() => {
    if (!spot) return undefined;
    const shapes: Array<{ orig: string; dest?: string; brush: string }> = [];
    const best = sanSquares(spot.example.fen, spot.example.best);
    const played = sanSquares(spot.example.fen, spot.example.played);
    if (best) shapes.push({ orig: best[0], dest: best[1], brush: 'green' });
    if (played) shapes.push({ orig: played[0], dest: played[1], brush: 'red' });
    return shapes;
  }, [spot]);

  const dropMax = Math.max(1, ...sys.firstDrops.byMove.map((b) => b.n));
  const missing = sys.keyPositions - sys.enrolled;
  const ex = spot?.example;

  return (
    <TrainerLayout
      board={<Board fen={ex ? ex.fen : frame?.fen ?? START_FEN} orientation={viewSide(sys.userColor, flip)} lastMove={spot ? undefined : frame?.last} movableColor="none" shapes={spot ? spotShapes : []} />}
      strip={<StepBar at={spot ? 0 : at} end={spot ? 0 : maxStep} onGo={goto} onFlip={() => setFlip((f) => !f)} />}
      actions={<>
        {missing > 0 && <Button variant="plain" onClick={enroll} disabled={busy}>Drill {missing === sys.keyPositions ? '' : 'the other '}{missing} {missing === 1 ? 'position' : 'positions'}</Button>}
        {sys.sparArmed && <Button variant="quiet" onClick={disarm} disabled={busy}>Cancel the game</Button>}
        <Button className="end" onClick={spar} disabled={busy}>Play against it</Button>
      </>}
    >
      {top}
      {msg && <p role="status">{msg}</p>}
      {sys.sparArmed && <p>Your next game in Spar starts with this opening.</p>}
      <div className="kv">
        <span>Won <b>{sys.record.w}</b></span><span>Drawn <b>{sys.record.d}</b></span><span>Lost <b>{sys.record.l}</b></span>
        {sys.avgAccuracy != null && <span>Accuracy <b>{sys.avgAccuracy}</b></span>}
        <span><b>{sys.enrolled}</b> of <b>{sys.keyPositions}</b> positions in your drill</span>
      </div>

      {ex ? (
        <Verdict title={`Move ${Math.ceil(ex.ply / 2)}. You played ${moveName(ex.played)}, best was ${moveName(ex.best)}.`}>
          <p>{ex.allowedMate ? 'It allowed mate.' : `It cost ${ex.esLoss} points of win chance out of 100.`}</p>
          <div className="ui-row"><Button variant="plain" size="sm" onClick={() => setSpot(null)}>Back to the lines</Button></div>
        </Verdict>
      ) : (
        <>
          <h3>{line ? dedash(line.name) : ''}</h3>
          <Moves sans={line?.sans ?? []} at={at} onGo={goto} marked={(i) => !!line?.notes.some((n) => n.ply === i)} />
          <p>{note ? <><b>{moveName(note.san)}.</b> {dedash(note.why)}</>
            : nextNote ? <>Next is <b>{moveName(nextNote.san)}.</b> {dedash(nextNote.why)}</>
              : at === 0 ? 'Step through the line. The underlined moves are explained.' : null}</p>
        </>
      )}

      <h3>The plan</h3>
      <p>{dedash(sys.plan)}</p>

      <h3>Lines to know</h3>
      <div className="ui-rows">
        {sys.lines.map((l, i) => (
          <button key={i} type="button" className={`ui-rowlink${i === lineIdx && !spot ? ' sel' : ''}`} aria-pressed={i === lineIdx && !spot} onClick={() => { setSpot(null); setLineIdx(i); setStep(0); }}>
            <span className="name">{dedash(l.name)}</span><span className="note">{lineText(l.sans, 6)}</span>
          </button>
        ))}
      </div>

      <h3>Where it goes wrong in your games</h3>
      <p>
        {sys.firstDrops.dropped} of your {sys.analyzed} analysed games in it turned against you
        {sys.firstDrops.medianDropMove != null && <>, half of them by move {sys.firstDrops.medianDropMove}</>}. The bars count those games by the move where it happened.
      </p>
      <div className="ui-bars">
        {sys.firstDrops.byMove.map((b) => [
          <span key={`${b.label}l`}>{b.label.replace('25+', '25 and later').replace(/^./, (c) => c.toUpperCase())}</span>,
          <svg key={`${b.label}b`} viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect width={(b.n / dropMax) * 100} height="8" /></svg>,
          <span key={`${b.label}n`}>{b.n}</span>,
        ])}
      </div>
      <div className="ui-rows">
        {sys.troubleSpots.length === 0 && <p>No mistakes found in these games yet.</p>}
        {sys.troubleSpots.map((t, i) => (
          <button key={i} type="button" className={`ui-rowlink${spot === t ? ' sel' : ''}`} aria-pressed={spot === t} onClick={() => setSpot(spot === t ? null : t)}>
            <span className="name">Moves {t.moveFrom} to {t.moveTo}</span>
            <span className="count">{t.count} {t.count === 1 ? 'mistake' : 'mistakes'}</span>
            <span className="note">{dedash(t.opening)}. Like {moveName(t.example.played)} instead of {moveName(t.example.best)}</span>
          </button>
        ))}
      </div>
    </TrainerLayout>
  );
}

export default function ProblemLines({ tabs }: { tabs: ReactNode }) {
  const [report, setReport] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setReport(await api<Report>('/nemesis/report')); setErr(null); } catch (e) { setErr(errText(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (err || !report || report.systems.length === 0) {
    return (
      <TrainerLayout board={<Board fen={START_FEN} orientation={viewSide('white')} movableColor="none" />} strip={<StepBar />}>
        {tabs}
        {err ? <EmptyState title="Your problem lines could not be loaded" body={err} action={<Button variant="plain" onClick={load}>Try again</Button>} />
          : report ? <EmptyState title="No problem lines yet" body="They come from your analysed games." />
            : <Spinner label="Reading your games in these openings" />}
      </TrainerLayout>
    );
  }

  const systems = [...report.systems].sort((a, b) => a.record.scorePct - b.record.scorePct);
  const sys = systems.find((s) => s.id === pick) ?? systems[0];
  return (
    <SystemView key={sys.id} sys={sys} onRefresh={load} top={<>
      {tabs}
      {systems.length > 1 && <p><Segmented value={sys.id} options={systems.map((s) => ({ value: s.id, label: dedash(s.label) }))} onChange={setPick} label="Opening" /></p>}
    </>} />
  );
}
