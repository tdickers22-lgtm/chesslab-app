import { useCallback, useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import Board, { type OverlayShapeLike } from '../../components/Board';
import { moveName, SPEED_MS, pref } from '../../lib/settings';
import { StepBar } from '../../ui/StepBar';
import type { Say, Show } from '../../../../shared/lessonShape';

export interface Frame { fen: string; san?: string; last?: [string, string] }
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function framesOf(fen: string, line: readonly string[] = []): Frame[] {
  const out: Frame[] = [{ fen }];
  if (!line.length) return out;
  try {
    const c = new Chess(fen);
    for (const san of line) { const m = c.move(san); out.push({ fen: c.fen(), san: m.san, last: [m.from, m.to] }); }
  } catch {  }
  return out;
}

const BRUSH = { key: 'line', good: 'best', bad: 'threat' } as const;
export function marksOf(s: Pick<Show, 'squares' | 'arrows'> | null | undefined): OverlayShapeLike[] {
  return [
    ...(s?.squares ?? []).map(([sq, tint]) => ({ orig: sq, below: true, customSvg: { html: `<rect class="ov-mark ${tint}" x="0" y="0" width="100" height="100" />` } })),
    ...(s?.arrows ?? []).map(([a, b, tint]) => ({ orig: a, dest: b, brush: BRUSH[tint] })),
  ];
}

export function useShow(base: string, first: Show | null) {
  const [show, setShow] = useState<Show | null>(first);
  const [at, setAt] = useState(0);
  const [run, setRun] = useState(false);
  const frames = useMemo(() => framesOf(show?.fen ?? base, show?.line), [base, show]);
  const end = frames.length - 1;
  const put = useCallback((s: Show | null) => { setShow(s); setAt(0); setRun(!!s?.line?.length); }, []);
  useEffect(() => {
    if (!run) return;
    if (at >= end) { setRun(false); return; }
    const t = window.setTimeout(() => setAt((i) => i + 1), at === 0 ? 450 : 550 + SPEED_MS[pref('board.speed')]);
    return () => window.clearTimeout(t);
  }, [run, at, end]);
  const go = useCallback((i: number) => { setRun(false); setAt(Math.max(0, Math.min(end, i))); }, [end]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || behind() || end === 0 || typing(e.target)) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); go(at + 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [at, end, go]);
  const cur = frames[Math.min(at, end)], marks = useMemo(() => (at === end ? marksOf(show) : []), [show, at, end]);
  return { show, put, at, end, go, cur, marks, frames };
}
export type Shown = ReturnType<typeof useShow>;

export const behind = () => !!document.querySelector('.tr-keep[hidden]');
export const typing = (t: EventTarget | null) => ['INPUT', 'SELECT', 'TEXTAREA'].includes((t as HTMLElement | null)?.tagName ?? '');

export function ShowBoard({ b, side, children }: { b: Shown; side: 'white' | 'black'; children?: React.ReactNode }) {
  return <><Board fen={b.cur.fen} orientation={side} lastMove={b.cur.last} overlays={b.marks} />{children}</>;
}

export function ShowStrip({ b, onFlip }: { b: Shown; onFlip: () => void }) {
  return <>
    <StepBar at={b.at} end={b.end} onGo={b.end > 0 ? b.go : undefined} onFlip={onFlip} />
    {b.cur.san && <span className="ui-muted mono">{moveName(b.cur.san)}</span>}
  </>;
}

export const sentence = (text: string) => moveName(text).split(/(…[\w+#-]+|\b[a-h][1-8]?-(?:[a-h][1-8]|file|pawn)\b)/).map((x, i) => (i % 2 ? <span key={i} className="sh-one">{x}</span> : x));

export function Says({ says, chosen, onChoose }: { says: readonly Say[]; chosen: number | null; onChoose: (i: number) => void }) {
  return (
    <div className="sh-says">
      {says.map((s, i) => (s.show
        ? <button key={i} type="button" className={`sh-say${chosen === i ? ' on' : ''}`} aria-pressed={chosen === i} onClick={() => onChoose(i)}><span>{sentence(s.text)}</span><i aria-hidden="true">{s.show.line?.length ? 'Play it' : 'Show'}</i></button>
        : <p key={i} className="sh-plain">{sentence(s.text)}</p>))}
    </div>
  );
}
