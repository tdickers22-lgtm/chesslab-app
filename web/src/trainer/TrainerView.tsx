import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Board, { type OverlayShapeLike } from '../components/Board';
import CoachChat from '../components/CoachChat';
import Analysis from '../pages/Analysis';
import EngineLines from '../components/EngineLines';
import EvalBar from '../components/EvalBar';
import type { BoundRun } from '../lib/lineChips';
import { liveBarReading } from '../lib/liveEngine';
import { lineArrows } from '../lib/overlays';
import { moveName, usePrefs, viewSide } from '../lib/settings';
import { useLiveEngine } from '../lib/useLiveEngine';
import { usePhone } from '../lib/usePhone';
import { Button } from '../ui/Button';
import { Clock } from '../ui/Clock';
import Spinner from '../ui/Spinner';
import { StepBar, ToMove } from '../ui/StepBar';
import TrainerLayout from '../ui/TrainerLayout';
import { Verdict } from '../ui/Verdict';
import { played } from './say';
import { overPuzzle } from './overPuzzle';
import { useOver } from './useOver';
import { shown, type Trainer, type TrainerState } from './trainer';
import { useUnsent } from './browser';
import MoveEntry from './MoveEntry';
import './trainer.css';

const NO_BOARD = '8/8/8/8/8/8/8/8 w - - 0 1';

export interface TrainerViewProps {
  t: Trainer;
  s: TrainerState;

  loading?: string | null;
  prompt: string;

  about?: ReactNode;

  head?: ReactNode;

  outcome?: ReactNode | ((play: (from: string, uci: readonly string[]) => void) => ReactNode);

  source?: ReactNode;
  foot?: ReactNode;
  onNext: () => void;
  nextLabel?: string;

  autoNext?: number;

  more?: ReactNode;
  children?: ReactNode;

  skip?: boolean;

  answers?: ReactNode;

  noHint?: boolean;

  early?: boolean;

  noun?: string;

  verb?: string | null;

  lesson?: boolean;

  ask?: string;

  arrows?: ReadonlyArray<{ orig: string; dest?: string; brush: string }>;

  marks?: ReadonlyArray<{ fen: string; shapes: OverlayShapeLike[] }>;

  veil?: { fen: string | null; last?: [string, string]; lift?: boolean };
}

export default function TrainerView({ t, s, loading, prompt, about, head, outcome, source, foot, onNext, nextLabel = 'Next', autoNext = 0, more, children, answers, noHint, arrows, marks, veil, skip = true, early, noun = 'puzzle', verb = 'Solved', lesson, ask = 'Why does this work?' }: TrainerViewProps) {
  const his = usePrefs(), phone = usePhone(), unsent = useUnsent();
  const [flip, setFlip] = useState(false);
  const [lines, setLines] = useState(false);
  const [why, setWhy] = useState<{ nonce: number } | null>(null);
  const [preview, setPreview] = useState<string[] | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const [no, setNo] = useState<string | null>(null);
  const key = s.task?.key ?? '';
  useEffect(() => { setFlip(false); setWhy(null); setPreview(null); setPlaying(null); }, [key]);

  const all = shown(s), at = all[Math.min(s.view, Math.max(0, all.length - 1))];
  const fen = at?.fen ?? NO_BOARD, side = viewSide(s.color, flip);
  const done = s.phase === 'done', decided = s.result !== null;
  const judged = phone && decided && (done || s.phase === 'replied' || s.phase === 'checking');

  const top = useRef<HTMLDivElement>(null), step = s.phase === 'done' || s.phase === 'replied' ? s.phase : '';
  useEffect(() => { if (phone) top.current?.closest('main')?.scrollTo(0, 0); }, [phone, key, step]);

  const { over, open, close, drop } = useOver();
  const live = useLiveEngine(done && !over ? fen : null, { enabled: done && !over });

  const [left, setLeft] = useState<number | null>(null);
  const clean = done && s.result === 'solved' && !s.retry;
  useEffect(() => { setLeft(clean && autoNext > 0 ? autoNext : null); }, [clean, autoNext, key]);
  const next = useRef(onNext); next.current = onNext;
  useEffect(() => {
    if (left === null) return;
    if (left <= 0) { setLeft(null); next.current(); return; }
    const timer = window.setTimeout(() => setLeft((v) => (v === null ? null : v - 1)), 1000);
    const stop = () => setLeft(null);
    const on = ['pointerdown', 'keydown', 'wheel'] as const;
    on.forEach((e) => window.addEventListener(e, stop, { capture: true, passive: true }));
    return () => { window.clearTimeout(timer); on.forEach((e) => window.removeEventListener(e, stop, { capture: true })); };
  }, [left]);

  const settled = decided && !loading && (done || s.phase === 'replied' || s.phase === 'solving');
  const solving = s.phase === 'solving' || s.phase === 'guess';
  const analyse = () => {
    if (over || loading || (!settled && !(early && solving))) return;
    if (early) t.helped();
    const o = overPuzzle(t.get(), side);
    if (!o) return;
    setLeft(null); setPlaying(null); setPreview(null);
    open(o);
  };
  useEffect(() => { drop(); }, [key, drop]);

  const last = all.length - 1;
  useEffect(() => {
    if (playing === null) return;
    if (s.view >= playing || s.view >= last) { setPlaying(null); return; }
    const timer = window.setTimeout(() => t.go(s.view + 1), 550);
    return () => window.clearTimeout(timer);
  }, [playing, s.view, last, t]);
  const go = useCallback((i: number) => { setPlaying(null); t.go(i); }, [t]);
  const play = useCallback((from: string, uci: readonly string[]) => {
    const frames = shown(t.get()), i = frames.findIndex((f) => f.fen === from);
    setPreview(null);
    if (i < 0) return;
    t.go(i); t.playLine(uci);
    const end = t.get().view;
    t.go(i); setPlaying(end);
  }, [t]);

  useEffect(() => { setNo(null); }, [fen]);
  const veiled = !!veil && !veil.lift && !done && !s.showing && s.phase !== 'replied' && s.phase !== 'empty';
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (over || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('.ui-sheet')) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const does: Record<string, (() => void) | undefined> = {
      n: loading || (!skip && !decided) ? undefined : onNext, h: solving && !loading && !answers && !noHint ? () => { void t.hint(); } : undefined, r: decided && !loading ? () => t.tryAgain() : undefined,
      a: settled || (early && solving) ? analyse : undefined,

      ArrowLeft: veiled ? undefined : () => go(s.view - 1), ArrowRight: veiled ? undefined : () => go(s.view + 1),
    };
    const f = does[e.key];
    if (f) { e.preventDefault(); f(); }
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keys.current(e); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, []);

  const shapes = useMemo(() => {
    if (solving && arrows) return [...arrows];
    if (!solving || !s.hint || !s.hintUci) return [];
    const from = s.hintUci.slice(0, 2);
    return s.hint === 1 ? [{ orig: from, brush: 'blue' }] : [{ orig: from, dest: s.hintUci.slice(2, 4), brush: 'green' }];
  }, [solving, s.hint, s.hintUci, arrows]);
  const badge = s.mark && at?.last?.[1] === s.mark.square
    ? { square: s.mark.square, mark: s.mark.ok ? 'right' as const : 'wrong' as const } : null;

  const base = s.task?.setup && s.frames.length > 1 ? s.frames[1].fen : s.task?.fen;
  const coach = useMemo(() => {
    if (!base) return null;
    const line: string[] = [];
    let f = base;
    const first = s.task?.setup && s.frames.length > 1 ? 1 : 0;
    if (s.task?.play) return { target: { mode: 'position' as const, fen: base, line: s.frames.slice(first + 1, first + 9).map((x) => x.san!) }, chip: { positionFen: base } };
    for (const u of s.task?.line ?? []) { const m = played(f, u); if (!m) break; line.push(m.san); f = m.fen; }
    return { target: { mode: 'position' as const, fen: base, line }, chip: { positionFen: base } };
  }, [base, s.task, s.task?.play ? s.frames : null]);

  const title = done && lesson ? s.said?.title.replace(/^(.+) is right$/, 'Yes, $1') : !done || !verb ? s.said?.title
    : s.again ? (s.retry ? `${verb === 'Solved' ? 'Got it' : verb} this time` : `${verb} with a hint`) : s.result === 'solved' && !s.retry ? verb : s.said?.title;

  const body = done && !lesson ? [title !== s.said?.title && s.said ? `${s.said.title}.` : '', s.said?.body].filter(Boolean).join(' ') : s.said?.body;
  const tone = done ? ((s.result === 'solved' && !s.retry) || s.again ? 'right' : s.said?.tone) : s.said?.tone;
  const off = !!s.side && done;

  return (
    <>
    {over && <Analysis over={{ ...over, onBack: close, onNext: () => { close(); onNext(); }, nextLabel: s.result === null || s.phase === 'solving' ? 'Skip' : nextLabel, backLabel: `Back to the ${noun}` }} />}
    <div className="tr-keep" hidden={!!over}>
    <TrainerLayout
      flatEval={phone && !lesson}
      evalBar={!(phone && lesson) && <EvalBar reading={liveBarReading(live.snap)} source="Live engine" orientation={side} horizontal={phone} hidden={done ? null : 'The eval bar comes when you are done'} />}
      board={(
        <>
          {veiled && veil?.fen && <div className="tr-diagram"><Board key={`${key}.d`} fen={veil.fen} lastMove={veil.last} orientation={side} /></div>}
          <div className={veiled && veil?.fen ? 'tr-over' : undefined}>
            <Board key={key} fen={fen} orientation={side} lastMove={veiled ? undefined : at?.last} movableColor={loading ? 'none' : t.movable()} blindfold={veiled} onNoMove={(a, b) => setNo(`${a} to ${b}`)}
              onMove={(a, b, p) => { setPlaying(null); t.move(a, b, p); }} shapes={shapes} badge={veiled ? null : badge} overlays={preview ? lineArrows(preview) : marks?.find((m) => m.fen.split(' ')[0] === fen.split(' ')[0])?.shapes} />
          </div>
        </>
      )}
      strip={(
        <>
          <StepBar at={s.view} end={last} onGo={all.length > 1 && s.phase !== 'setup' && !veiled ? go : undefined} onFlip={() => setFlip((f) => !f)} />
          <span className="fill" />
          {off ? <Button variant="quiet" size="sm" onClick={() => t.back()}>Back to the {noun}</Button>
            : at?.san && s.phase !== 'setup' && <span className="ui-muted mono">{moveName(at.san)}</span>}
        </>
      )}
      actions={(
        <>
          {solving && answers ? answers : !decided || solving ? !noHint && (
            <Button variant="plain" onClick={() => { if (s.hint === 2) void t.show(); else void t.hint(); }} disabled={!solving || !!loading}>
              {s.hint === 0 ? 'Hint' : s.hint === 1 ? 'Show the move' : 'Show the rest'}
            </Button>
          ) : (
            <>
              <Button variant={s.phase === 'replied' ? 'main' : 'plain'} onClick={() => t.tryAgain()} disabled={!!loading}>Try again</Button>
              {!done && <Button variant="plain" onClick={() => { void t.show(); }} disabled={s.phase !== 'replied'}>Show</Button>}
            </>
          )}
          {more}
          {(decided || early) && <Button variant="plain" onClick={analyse} disabled={!settled && !(early && solving)}>Analysis</Button>}
          <Button variant={done ? 'main' : 'plain'} className="end" onClick={onNext} disabled={!!loading || (!skip && !decided)}>
            {!decided && skip && !loading ? 'Skip' : nextLabel}{left !== null ? ` in ${left}` : ''}
          </Button>
        </>
      )}
    >
      {!(lesson && judged) && children}
      <div className="ui-row tr-head" ref={top} hidden={lesson && judged}>
        {loading ? <Spinner label={loading} /> : <ToMove side={s.color} />}
        {his['puzzles.clock'] && !loading && !decided && s.since !== null && <Clock since={s.since - s.thought} />}
        {!loading && head}
      </div>

      {!judged && <p className="ui-prompt">{prompt}</p>}
      {about && !judged && <p className="ui-muted">{about}</p>}
      {veiled && !loading && <MoveEntry key={`${key}.${s.frames.length}`} fen={fen} on={solving} onMove={(a, b, p) => t.move(a, b, p)} no={no} setNo={setNo} />}
      {!loading && title && <Verdict tone={tone} title={moveName(title)}>{body && <p>{moveName(body)}</p>}</Verdict>}
      {!loading && decided && (typeof outcome === 'function' ? outcome(play) : outcome)}
      {done && (
        <div className="ui-row">
          {!why && <Button variant="plain" onClick={() => setWhy({ nonce: Date.now() })}>{ask}</Button>}
          {!lines && <Button variant="plain" onClick={() => setLines(true)}>Engine lines</Button>}
        </div>
      )}
      {done && lines && (
        <EngineLines snap={live.snap} fen={fen} status={live.status} error={live.error} onResume={live.resume} count={his['review.lines']}
          onPlay={(u) => play(fen, u)} onPreview={setPreview} extra={<Button variant="quiet" size="sm" onClick={() => setLines(false)}>Hide</Button>} />
      )}
      {done && why && coach && (
        <CoachChat className="tr-coach" target={coach.target} chip={coach.chip} pending={{ question: ask, nonce: why.nonce }}
          onPlayLine={(r: BoundRun) => play(r.fromFen, r.uci)} onPreviewLine={(r) => setPreview(r?.uci ?? null)}
          intro="The Coach looks at this position with Stockfish. Every sentence is checked before you see it." />
      )}
      {done && source}
      <div className="tl-foot">
        {unsent > 0 && <p role="status">{unsent} {unsent === 1 ? 'answer is' : 'answers are'} kept here until ChessLab takes {unsent === 1 ? 'it' : 'them'}.</p>}
        {foot}
        <p className="keys">N next, {answers || noHint ? '' : 'H hint, '}R try again, A analysis board, arrow keys step</p>
      </div>
    </TrainerLayout>
    </div>
    </>
  );
}
