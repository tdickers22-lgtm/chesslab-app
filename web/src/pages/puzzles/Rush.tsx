import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Puzzle } from '../../../../shared/types';
import { ratingText } from '../../../../shared/ratings';
import Board from '../../components/Board';
import { api, errText, newClientId } from '../../lib/api';
import { moveName, setPref, usePrefs, viewSide } from '../../lib/settings';
import { useRatings } from '../../lib/ratings';
import { useStudyBusy } from '../../lib/studyTracker';
import { BarRating, RatingNumber } from '../../ratings/SectionRating';
import { outbox, useTrainer } from '../../trainer/browser';
import TrainerView from '../../trainer/TrainerView';
import { Button, ButtonLink } from '../../ui/Button';
import { na } from '../../ui/Row';
import Spinner from '../../ui/Spinner';
import { ToMove } from '../../ui/StepBar';
import { Segmented } from '../../ui/Tabs';
import { toast } from '../../ui/Toast';
import TrainerLayout from '../../ui/TrainerLayout';
import { RUSH_MS, RushRun, STRIKES, answerOf, rushTask, type Miss, type RushMode } from './rushRun';
import './puzzles.css';
import './rush.css';

interface Stats { highScores: Record<RushMode, number>; totalRuns: number }
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const LABEL: Record<RushMode, string> = { '3min': '3 minutes', '5min': '5 minutes', survival: 'Survival' };
const MODES: readonly RushMode[] = ['3min', '5min', 'survival'];
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const later = (fn: () => void, ms: number) => { const t = window.setTimeout(fn, ms); return () => window.clearTimeout(t); };

export default function Rush() {
  const his = usePrefs(), mode = his['rush.mode'] as RushMode;
  const run = useRef<RushRun | null>(null);
  const [t, s] = useTrainer((task, a) => run.current?.answered(task, a), { pace: { setup: 350, reply: 250 }, showWhy: () => true });
  run.current ??= new RushRun({
    trainer: t, later, now: Date.now, newKey: newClientId,
    fetch: (solved, n, not) => api<{ puzzles: Array<{ puzzle: Puzzle }> }>(`/rush/next?mode=${run.current!.get().mode}&solved=${solved}&n=${n}&not=${not.slice(-200).join(',')}`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.puzzles.map((x) => x.puzzle)),
    send: (path, body, ok) => { outbox.send(path, body, { ok }); },
  });
  const rush = run.current, r = useSyncExternalStore(rush.subscribe, rush.get, rush.get);
  const [stats, setStats] = useState<Stats | null>(null);
  const [left, setLeft] = useState(0);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<number | null>(null);

  const [again, a] = useTrainer(() => {  });

  const loadStats = useCallback(() => { api<Stats>('/rush/stats').then(setStats).catch(() => {  }); }, []);
  useEffect(() => { loadStats(); }, [loadStats, r.end]);
  useEffect(() => () => rush.leave(), [rush]);
  const timed = RUSH_MS[r.mode] > 0;
  useStudyBusy('rush-run', r.phase === 'playing' && timed);
  useEffect(() => {
    if (r.phase !== 'playing') return;
    const tick = () => { rush.tick(); setLeft(Math.ceil(rush.left() / 1000)); };
    tick();
    const i = window.setInterval(tick, 100);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(i); document.removeEventListener('visibilitychange', tick); };
  }, [r.phase, rush]);

  const all = useRatings(), section = `rush.${r.phase === 'menu' ? mode : r.mode}`, his_ = all?.get(section), from = useRef<number | null>(null);
  const start = () => { from.current = all?.get(`rush.${mode}`)?.rating ?? null; setOpen(null); setKept(new Set()); rush.start(mode, his['rush.strikes']); };
  const look = (i: number) => { setOpen(i); again.load({ ...rushTask(r.misses[i].puzzle), lineOnly: false }); };
  const keep = async (list: Miss[]) => {
    const ids = list.map((m) => m.puzzle.id).filter((id) => !kept.has(id));
    try { await api('/model/srs/add', { json: { puzzleIds: ids, track: 'rush' } }); setKept((k) => new Set([...k, ...ids])); toast(ids.length === 1 ? 'It is in My mistakes now.' : `${ids.length} are in My mistakes now.`); } catch (e) { toast(errText(e)); }
  };

  if (r.phase === 'over' && open !== null && r.misses[open]) {
    const m = r.misses[open], more = open + 1 < r.misses.length;
    return (
      <TrainerView t={again} s={a} prompt="Find the best move." about={`Missed in this Rush, ${open + 1} of ${r.misses.length}. This try is not counted.`}
        onNext={() => (more ? look(open + 1) : setOpen(null))} nextLabel={more ? 'Next one' : 'Back to the result'}
        outcome={<div className="pz-outcome"><p className="ui-muted">Puzzle {m.puzzle.rating}</p></div>}
        more={<Button variant="plain" onClick={() => void keep([m])} disabled={kept.has(m.puzzle.id)}>{kept.has(m.puzzle.id) ? 'Kept' : 'Keep'}</Button>}
        foot={<p>Keep puts it in My mistakes. <button type="button" className="ui-link" onClick={() => setOpen(null)}>Back to the result</button></p>} />
    );
  }

  const playing = r.phase === 'playing';
  const at = s.frames.length ? (s.side ? s.side.frames[s.side.frames.length - 1] : s.frames[s.frames.length - 1]) : null;
  const badge = s.mark ? { square: s.mark.square, mark: s.mark.ok ? 'right' as const : 'wrong' as const } : null;
  const best = stats?.highScores?.[r.mode] ?? 0, score = r.end?.score ?? r.score;
  const modes = (
    <>
      <Segmented value={mode} label="Length" onChange={(m) => setPref('rush.mode', m)} options={MODES.map((m) => ({ value: m, label: LABEL[m] }))} />
      <p className="ui-muted rush-rule">
        {mode === 'survival' ? 'No clock. Three misses end it.' : his['rush.strikes'] ? 'Beat the clock. Three misses end it.' : 'Beat the clock.'} Every one you solve makes the next one harder.
        {mode !== 'survival' && ' The clock runs only while it is your move.'}
      </p>
    </>
  );
  const kept_ = r.misses.length > 0 && r.misses.every((m) => kept.has(m.puzzle.id));

  return (
    <TrainerLayout
      board={(
        <div className={`rush-board${r.flash ? ` flash-${r.flash}` : ''}`}>
          <Board key={s.task?.key ?? 'none'} fen={at?.fen ?? START_FEN} orientation={viewSide(at ? s.color : 'white', false)} lastMove={at?.last} badge={badge}
            movableColor={playing && r.puzzle && s.phase === 'solving' ? s.color : 'none'} onMove={(x, y, p) => t.move(x, y, p)} />
        </div>
      )}
      strip={playing && s.task ? <ToMove side={s.color} /> : null}
      actions={playing ? <Button variant="plain" className="end" onClick={() => rush.end()}>End this Rush</Button> : (
        <>
          {r.phase === 'over' && r.misses.length > 0 && <Button variant="plain" onClick={() => void keep(r.misses)} disabled={kept_}>{kept_ ? 'In My mistakes' : 'Add the misses to My mistakes'}</Button>}
          <Button className="end" onClick={start}>{r.phase === 'over' ? 'Play again' : 'Start'}</Button>
        </>
      )}
    >
      <BarRating id={section} />
      {r.phase === 'menu' && modes}
      {playing && (
        <>
          <p className={`rush-clock${timed && left <= 20 ? ' low' : ''}`} role="timer">{timed ? mmss(left) : 'No clock'}</p>
          <p className="kv ui-lead"><span>Solved <b>{r.score}</b></span><span>Misses <b>{r.misses.length}{r.strikes ? ` of ${STRIKES}` : ''}</b></span></p>
          {!s.task && !r.puzzle ? <Spinner label="Loading the first ones" /> : <p className="ui-prompt">Find the best move.</p>}
          {his['puzzles.showRating'] && r.puzzle && <p className="ui-muted">Rated {r.puzzle.rating}</p>}
        </>
      )}
      {r.phase === 'over' && (
        <>
          <p className="ui-prompt">{score} solved.{r.end?.isNewHigh ? ' Your best yet.' : r.end && best > score ? ` Your best is ${best}.` : ''}</p>
          <p className="kv">{r.top !== null && <span>Hardest solved <b>{r.top}</b></span>}<span>Misses <b>{r.misses.length}</b></span><span>Your time <b>{mmss(Math.round(r.used / 1000))}</b></span>{his_ && his_.n > 0 && <span>Rating <b>{ratingText(his_)}</b>{from.current !== null ? ` (${his_.rating - from.current > 0 ? '+' : ''}${his_.rating - from.current})` : ''}</span>}{!r.end && <span>Saving</span>}</p>
          {r.misses.length > 0 && (
            <section aria-labelledby="rush-m">
              <h2 id="rush-m">The ones you missed</h2>
              <div className="ui-rows">
                {r.misses.map((m, i) => {
                  const w = answerOf(m);
                  return (
                    <button key={m.puzzle.id} type="button" className="ui-rowlink" onClick={() => look(i)}>
                      <span className="name">{w.right ? moveName(w.right) : 'The answer'}{w.his ? `, not ${moveName(w.his)}` : ''}</span>
                      <span className="count">{m.puzzle.rating}</span>
                      <span className="note">Try it again</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
          {modes}
        </>
      )}
      {!playing && (
        <div className="tl-foot">
          <p className="kv">
            {MODES.map((m) => <span key={m}>{LABEL[m]} <b><RatingNumber id={`rush.${m}`} /></b>, best <b>{na(stats?.highScores?.[m] || null)}</b></span>)}
          </p>
          <p><ButtonLink variant="quiet" size="sm" to="/puzzles/mistakes">My mistakes</ButtonLink></p>
        </div>
      )}
    </TrainerLayout>
  );
}
