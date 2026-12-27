import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { LeftLine, OpeningsStatus } from '../../../../shared/openings';
import Board from '../../components/Board';
import { api, errText } from '../../lib/api';
import { moveName, viewSide } from '../../lib/settings';
import { Button } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Row } from '../../ui/Row';
import { useStepKeys } from '../../ui/Moves';
import Spinner from '../../ui/Spinner';
import StepBar, { ToMove } from '../../ui/StepBar';
import { TrainerLayout } from '../../ui/TrainerLayout';
import { Verdict } from '../../ui/Verdict';
import { atMove } from '../puzzles/cardTask';
import { framesOf, gamesText, linesHref, names, pathText, pct, sideName, START_FEN, StatusNote, ucisOf, type Color } from './common';

const keyOf = (x: LeftLine): string => `${x.color}|${x.fen}|${x.played.move}`;
const what = (x: LeftLine): string => (x.loss === null ? '' : x.loss < 0.015 ? 'It is as good' : x.loss <= 0.04 ? `It lowers your chances by only ${pct(x.loss)}` : `It lowers your chances by ${pct(x.loss)}`);

export default function LeftLines({ color, tabs, status }: { color?: Color; tabs: ReactNode; status: OpeningsStatus | null }) {
  const [got, setGot] = useState<{ left: LeftLine[]; scanned: number; followed: number } | null>(null), [failed, setFailed] = useState<string | null>(null);
  const [id, setId] = useState<string | null>(null), [flip, setFlip] = useState(false), [step, setStep] = useState<number | null>(null), [busy, setBusy] = useState(false), [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => api<NonNullable<typeof got>>('/repertoire/deviations?limit=60').then((r) => { setGot(r); setFailed(null); }).catch((e) => { setGot({ left: [], scanned: 0, followed: 0 }); setFailed(errText(e)); }), []);
  const built = status?.built?.ts;
  useEffect(() => { void load(); }, [load, built]);
  const list = useMemo(() => (got?.left ?? []).filter((x) => !color || x.color === color), [got, color]), i = Math.max(0, list.findIndex((x) => keyOf(x) === id)), x = list[i] ?? null;
  const frames = useMemo(() => framesOf(x?.path ?? []), [x]), end = frames.length - 1, at = Math.min(step ?? end, end), here = frames[at];
  const pick = (k: number) => { const to = list[k]; if (to) { setId(keyOf(to)); setStep(null); setMsg(null); } };
  useStepKeys(at, end, setStep, !!x);
  const shapes = useMemo(() => {
    if (!x || at !== end) return [];
    const to = x.line.flatMap((san) => { const u = ucisOf([...x.path, san])[x.path.length]; return u ? [{ orig: u.slice(0, 2), dest: u.slice(2, 4), brush: 'green' }] : []; });
    return [...to, { orig: x.played.move.slice(0, 2), dest: x.played.move.slice(2, 4), brush: 'blue' }];
  }, [x, at, end]);
  const adopt = async () => {
    if (!x) return;
    setBusy(true); setMsg(null);
    try { await api('/repertoire/choose', { json: { color: x.color, fen: x.fen, move: x.played.move } }); await load(); setMsg(`${x.played.san} is your line now.`); } catch (e) { setMsg(`That did not work. ${errText(e)}`); } finally { setBusy(false); }
  };
  const some = !!status && (status.lines.white > 0 || status.lines.black > 0);
  return (
    <TrainerLayout
      board={<Board fen={x ? here.fen : START_FEN} orientation={viewSide(x?.color ?? color ?? 'white', flip)} lastMove={x ? here.last : undefined} movableColor="none" shapes={shapes} />}
      strip={<StepBar at={at} end={end} onGo={x ? setStep : undefined} onFlip={() => setFlip((f) => !f)} />}
      actions={<>
        <Button variant="plain" disabled={!x || busy} onClick={() => { void adopt(); }}>{x ? `Play ${moveName(x.played.san)} from now on` : 'Make it my line'}</Button>
        <Button className="end" disabled={i >= list.length - 1} onClick={() => pick(i + 1)}>Next</Button>
      </>}
    >
      {tabs}
      <StatusNote s={status} color={color} />
      {msg && <p role="status">{msg}</p>}
      {!got && <Spinner label="Reading your games" />}
      {failed && <EmptyState title="Your games could not be read" body={failed} action={<Button variant="plain" onClick={() => { void load(); }}>Try again</Button>} />}
      {got && !failed && !x && some && <EmptyState title="You kept to your lines" body={`In your last ${gamesText(got.scanned)} you played your lines as long as they go.`} />}
      {x && (
        <>
          <ToMove side={x.color} you />
          <Verdict title={`You played ${moveName(x.played.san)}. Your line is ${names(x.line)}.`}>
            <p>{pathText(x.path)}</p>
            <p>{[what(x), x.n > 1 ? `It happened in ${gamesText(x.n)}` : ''].filter(Boolean).join('. ')}{what(x) || x.n > 1 ? '. ' : ''}<Link to={atMove(x.last.id, x.path.length + 1)!}>Open the latest game</Link></p>
          </Verdict>
          <p><Link to={linesHref(x.color, x.path)}>This position in My lines</Link></p>
          <p className="ui-muted">{got!.followed} of your last {gamesText(got!.scanned)} kept to your lines as long as they go.</p>
          <div className="ui-rows">
            {list.map((l, k) => (
              <Row key={keyOf(l)} sel={k === i} onClick={() => pick(k)} name={`${moveName(l.played.san)} instead of ${names(l.line)}`} count={gamesText(l.n)}
                note={`${sideName(l.color)}, move ${Math.floor(l.path.length / 2) + 1}${l.name ? `, ${l.name}` : ''}`} />
            ))}
          </div>
        </>
      )}
    </TrainerLayout>
  );
}
