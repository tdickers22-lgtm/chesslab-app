import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import CoachChat from '../../components/CoachChat';
import Analysis from '../Analysis';
import { usePhone } from '../../lib/usePhone';
import { useOver } from '../../trainer/useOver';
import { Button } from '../../ui/Button';
import { TrainerLayout } from '../../ui/TrainerLayout';

export const LessonFrame = createContext<{ head: ReactNode; nav: ReactNode; onNext?: () => void; onBack?: () => void }>({ head: null, nav: null });

export default function StepSplit({ board, children, controls, look }: { board: ReactNode; children: ReactNode; controls?: ReactNode; look?: { fen: string; side: 'white' | 'black' } }) {
  const frame = useContext(LessonFrame), { over, open, close } = useOver();
  return (
    <>
      {over && <Analysis over={{ ...over, onBack: close, onNext: close, nextLabel: undefined, backLabel: 'Back to the lesson' }} />}
      <div className="tr-keep" hidden={!!over} data-over={over ? '' : undefined}>
        <TrainerLayout className="ls-split" board={<div className="ls-board">{board}</div>} actions={frame.nav}
          strip={<>{controls}{look && <><span className="fill" /><Button variant="quiet" size="sm" onClick={() => open({ fen: look.fen, line: [], side: null, at: 0, orientation: look.side })}>Analysis</Button></>}</>}>
          {frame.head}
          <div className="ls-side">{children}</div>
        </TrainerLayout>
      </div>
    </>
  );
}

export function useInView(now: string, from: string) {
  const ref = useRef<HTMLDivElement>(null), phone = usePhone();
  useEffect(() => {
    if (!phone || !now) return;
    const id = requestAnimationFrame(() => {
      const el = ref.current, tl = el?.closest('.tl'), bar = tl?.querySelector('.tl-actions'), board = tl?.querySelector('.tl-board'), first = el?.parentElement?.querySelector(from);
      if (!el || !bar || !board) return;
      const by = Math.min(el.getBoundingClientRect().bottom + 8 - bar.getBoundingClientRect().top, first ? first.getBoundingClientRect().top - 8 - board.getBoundingClientRect().bottom : Infinity);
      if (by > 0) el.closest('main')?.scrollBy({ top: by });
    });
    return () => cancelAnimationFrame(id);
  }, [now, from, phone]);
  return ref;
}

export function LessonCoach({ fen, line, suggestions }: { fen: string; line?: string[]; suggestions?: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView?.({ block: 'end' }); }, []);
  const lineKey = (line ?? []).join(' ');

  const target = useMemo(() => ({ mode: 'position' as const, fen, ...(lineKey ? { line: lineKey.split(' ') } : {}) }), [fen, lineKey]);
  const chip = useMemo(() => ({ positionFen: fen }), [fen]);
  return (
    <div className="ls-coach" ref={ref}>
      <CoachChat target={target} chip={chip} autoPlay={false} suggestions={suggestions} />
    </div>
  );
}
