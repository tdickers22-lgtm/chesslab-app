import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { OpeningsStatus, ProblemLine } from '../../../../shared/openings';
import Board from '../../components/Board';
import { api, errText } from '../../lib/api';
import { moveName, usePref, viewSide } from '../../lib/settings';
import { useOver } from '../../trainer/useOver';
import { Button } from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import { Row } from '../../ui/Row';
import { Moves, useStepKeys } from '../../ui/Moves';
import Spinner from '../../ui/Spinner';
import StepBar from '../../ui/StepBar';
import { TrainerLayout } from '../../ui/TrainerLayout';
import Analysis from '../Analysis';
import { drillHref, framesOf, gamesText, linesHref, pathText, pct, sideName, START_FEN, StatusNote, ucisOf, type Color } from './common';

const arrow = (uci: string, brush: string) => ({ orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush });

export default function ProblemLines({ color, tabs, status }: { color?: Color; tabs: ReactNode; status: OpeningsStatus | null }) {
  const navigate = useNavigate(), withNames = usePref('openings.names');
  const [all, setAll] = useState<ProblemLine[] | null>(null), [failed, setFailed] = useState<string | null>(null), [id, setId] = useState<string | null>(null);
  const [step, setStep] = useState<number | null>(null), [flip, setFlip] = useState(false), [busy, setBusy] = useState(false), [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => api<{ lines: ProblemLine[] }>(`/repertoire/problems${color ? `?color=${color}` : ''}`).then((r) => { setAll(r.lines); setFailed(null); }).catch((e) => { setAll([]); setFailed(errText(e)); }), [color]);
  const built = status?.built?.ts;
  useEffect(() => { void load(); }, [load, built]);

  const x = all?.find((l) => l.id === id) ?? all?.[0] ?? null, way = useMemo(() => (x ? x.instead && x.instead.path.length > x.path.length ? x.instead.path : x.path : []), [x]);
  const frames = useMemo(() => framesOf(way), [way]), end = frames.length - 1, at = Math.min(step ?? end, end), here = frames[at], whole = useOver();
  useStepKeys(at, end, setStep, !whole.over);
  useEffect(() => { setStep(null); setMsg(null); }, [x?.id]);
  const shapes = x?.instead && here.fen.split(' ').slice(0, 4).join() === x.instead.fen.split(' ').slice(0, 4).join() ? [arrow(x.instead.move, 'red'), arrow(x.instead.betterMove, 'green')] : [];

  const act = async (what: () => Promise<unknown>, ok: string | null) => {
    setBusy(true); setMsg(null);
    try { await what(); if (ok) { await load(); setMsg(ok); } } catch (e) { setMsg(`That did not work. ${errText(e)}`); } finally { setBusy(false); }
  };
  const spar = (l: ProblemLine) => act(async () => { await api('/repertoire/spar', { json: { id: l.id } }); navigate('/play/spar'); }, null);
  const some = !!status && (status.lines.white > 0 || status.lines.black > 0);
  return (
    <>
      {whole.over && x && <Analysis over={{ ...whole.over, onBack: whole.close, onNext: () => { whole.close(); navigate(drillHref({ color: x.color, m: x.path })); }, nextLabel: 'Train it', backLabel: 'Back to the problem lines' }} />}
      <div className="tr-keep" hidden={!!whole.over}>
        <TrainerLayout
          board={<Board fen={x ? here.fen : START_FEN} orientation={viewSide(x?.color ?? color ?? 'white', flip)} lastMove={x ? here.last : undefined} movableColor="none" shapes={shapes} />}
          strip={<StepBar at={at} end={end} onGo={x ? setStep : undefined} onFlip={() => setFlip((f) => !f)} />}
          actions={x ? <>
            <Button onClick={() => navigate(drillHref({ color: x.color, m: x.path }))}>Train it</Button>
            <Button variant="plain" onClick={() => { void spar(x); }} disabled={busy}>Play against it</Button>
            <Button variant="plain" onClick={() => whole.open({ fen: START_FEN, line: ucisOf(way), side: null, at, orientation: viewSide(x.color, flip) })}>Analysis</Button>
          </> : null}
        >
          {tabs}
          <StatusNote s={status} color={color} />
          {!all && <Spinner label="Looking through your games" />}
          {failed && <EmptyState title="Your problem lines could not be loaded" body={failed} action={<Button variant="plain" onClick={() => { void load(); }}>Try again</Button>} />}
          {all && !failed && !all.length && some && <EmptyState title="No problem lines" body="In no opening do you score clearly less than your rating lets one expect. This looks at positions you had in ten games or more." />}
          {msg && <p role="status">{msg}</p>}
          {x && (
            <>
              <p className="ui-prompt">{withNames ? x.name : `As ${sideName(x.color)}`}</p>
              <Moves sans={frames.slice(1).map((f) => f.san!)} at={at} onGo={setStep} />
              <p>You score {pct(x.score)} here in {gamesText(x.n)} as {sideName(x.color)}. The ratings said {pct(x.expected)}.{x.worth !== null ? ` The position itself is worth ${pct(x.worth)} for you.` : ''}</p>
              {x.instead ? (
                <>
                  <p>{x.instead.path.length > x.path.length ? `After ${pathText(x.instead.path)} you` : 'You'} played {moveName(x.instead.san)} in {gamesText(x.instead.n)}. It costs {pct(x.instead.loss)} of your expected score. <b>{moveName(x.instead.better)}</b> is better.</p>
                  {x.instead.chosen ? <p className="ui-muted">{moveName(x.instead.better)} is your line now.</p>
                    : <p><Button variant="plain" size="sm" disabled={busy} onClick={() => { const i = x.instead!; void act(() => api('/repertoire/choose', { json: { color: x.color, fen: i.fen, move: i.betterMove } }), `${i.better} is your line now. The drill asks it.`); }}>Play {moveName(x.instead.better)} from now on</Button></p>}
                </>
              ) : <p>No single move stands out in these games. Playing against it shows where it goes wrong.</p>}
              {x.armed && <p>Your next game in Spar starts with it. <Button variant="quiet" size="sm" disabled={busy} onClick={() => { void act(() => api('/repertoire/spar', { json: { id: null } }), 'Spar starts as usual again.'); }}>Not any more</Button></p>}
              <p><Link to={linesHref(x.color, x.path)}>This position in My lines</Link></p>
              {all!.length > 1 && (
                <div className="ui-rows">
                  {all!.map((l) => (
                    <Row key={l.id} sel={l === x} onClick={() => setId(l.id)} name={withNames ? l.name : pathText(l.path)} count={`${pct(l.score)} in ${gamesText(l.n)}`} note={`${sideName(l.color)}. ${pathText(l.path)}`} />
                  ))}
                </div>
              )}
            </>
          )}
        </TrainerLayout>
      </div>
    </>
  );
}
