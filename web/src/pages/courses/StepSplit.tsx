import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import CoachChat from '../../components/CoachChat';
import { TrainerLayout } from '../../ui/TrainerLayout';

export const LessonFrame = createContext<{ head: ReactNode; nav: ReactNode }>({ head: null, nav: null });

export default function StepSplit({ board, children, controls }: { board: ReactNode; children: ReactNode; controls?: ReactNode }) {
  const frame = useContext(LessonFrame);
  return (
    <TrainerLayout className="ls-split" board={<div className="ls-board">{board}</div>} strip={controls} actions={frame.nav}>
      {frame.head}
      <div className="ls-side">{children}</div>
    </TrainerLayout>
  );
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
