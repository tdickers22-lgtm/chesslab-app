import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { hasPage } from '../../../../shared/routes';
import { usePhone } from '../../lib/usePhone';
import type { Say } from '../../../../shared/lessonShape';
import type { CourseExercise, Judgement } from '../../../../shared/types';
import type { ExerciseOutcome } from '../../lib/lessonSteps';
import { useTrainer } from '../../trainer/browser';
import type { TrainerDeps } from '../../trainer/trainer';
import TrainerView from '../../trainer/TrainerView';
import { Button } from '../../ui/Button';
import { Row, Rows } from '../../ui/Row';
import Markdown from './Markdown';
import { framesOf, marksOf, Says } from './show';
import { trapOf, warned } from './slipReason';
import { LessonFrame } from './StepSplit';

export interface TaskProps {
  ex: CourseExercise;
  kicker: string;

  from?: { courseId: string; lessonId?: string };
  intro?: string | null;

  tried: boolean;
  onOutcome?: (o: ExerciseOutcome) => void;

  why?: readonly Say[];

  source?: ReactNode;
  children?: ReactNode;
}

const uciLine = (fen: string, line: readonly string[]): string[] => {
  const out: string[] = [];
  for (const f of framesOf(fen, line).slice(1)) out.push(f.last!.join(''));
  return out;
};
const NOTHING: Judgement = { verdict: 'wrong', equivalent: false, before: null, after: null, loss: null, played: '', bestUci: null, bestCp: null, playedCp: null, lossCp: null, source: null };

export default function LessonTask({ ex, kicker, from, intro, tried, onOutcome, why: said, source, children }: TaskProps) {
  const frame = useContext(LessonFrame), phone = usePhone();
  const tell = useRef(onOutcome); tell.current = onOutcome;
  const solved = useCallback(() => {
    tell.current?.('solved');

    if (from) api(`/courses/${from.courseId}/solved`, { json: { fen: ex.fen, solution: ex.solution, prompt: ex.prompt, lessonId: from.lessonId } }).catch(() => {});
  }, [ex, from?.courseId, from?.lessonId]);
  const deps = useMemo((): Partial<TrainerDeps> => ({
    ...(from && { judge: async ({ uci }: { uci: string }) => {
      const j: Judgement = { ...NOTHING, ...await api<Partial<Judgement>>(`/courses/${from.courseId}/answer`, { json: { fen: ex.fen, move: uci, lessonId: from.lessonId, line: ex.solution }, signal: AbortSignal.timeout(20_000) }) };

      const line = ex.traps?.find((x) => x.uci === uci)?.say.show?.line;
      return line && line.length > 1 && j.verdict === 'wrong' ? { ...j, reply: uciLine(ex.fen, line).slice(1) } : j;
    } }),

    acceptGood: () => true,
  }), [ex, from?.courseId, from?.lessonId]);
  const [t, s] = useTrainer((_, a) => { if (a.ok) solved(); else tell.current?.(a.how === 'shown' ? 'shown' : 'tried'); }, deps);
  useEffect(() => { t.load({ key: `${ex.fen}|${ex.solution[0]}`, fen: ex.fen, line: ex.solution.slice(0, 1) }); }, [t, ex]);
  const seen = s.showing || s.hint === 2, again = s.phase === 'done' && s.again;
  useEffect(() => { if (seen) tell.current?.('shown'); }, [seen]);
  useEffect(() => { if (again) solved(); }, [again, solved]);

  const [chosen, setChosen] = useState<number | null>(null);

  const marks = useMemo(() => {
    const say = s.phase === 'done' ? (chosen === null ? [] : [(said ?? ex.why)?.[chosen]]) : s.phase === 'replied' ? (ex.traps ?? []).map((x) => x.say) : [];
    return say.flatMap((x) => (x?.show?.line ? [{ fen: framesOf(ex.fen, x.show.line).at(-1)!.fen, shapes: marksOf(x.show) }] : []));
  }, [s.phase, chosen, said, ex]);
  const why = (play: (fen: string, uci: readonly string[]) => void) => {
    if (s.phase !== 'done') {

      const line = s.phase === 'replied' ? trapOf(s, ex.traps)?.say.show?.line : null;
      return line && line.length > 2 ? <div className="ls-why"><div><Button variant="plain" onClick={() => play(ex.fen, uciLine(ex.fen, line))}>Play it</Button></div></div> : null;
    }
    const list = said ?? ex.why;
    if (list?.length) return <div className="ls-why"><Says says={list.map((w) => (w.show?.line ? w : { ...w, show: undefined }))} chosen={chosen} onChoose={(i) => { setChosen(i); play(ex.fen, uciLine(ex.fen, list[i].show!.line!)); }} /></div>;
    return ex.explanation ? <div className="ls-why"><Markdown md={ex.explanation} className="ls-text" /></div> : null;
  };
  const master = ex.gameName && ex.sourceRef && hasPage('Classics') ? <Rows><Row to={`/master-games?game=${encodeURIComponent(ex.sourceRef.split(':')[0])}`} name={ex.gameName} note="See the whole game" /></Rows> : null;
  return (
    <TrainerView t={t} s={warned(s, ex.traps)} prompt={ex.prompt} noun="lesson" lesson skip={tried} onNext={frame.onNext ?? (() => {  })} nextLabel={phone ? 'Next' : 'Continue'}
      about={<>{ex.fromGame && 'From your own game. '}{intro}</>}

      more={frame.onBack && s.phase !== 'replied' && !(phone && s.result) && <Button variant="plain" onClick={frame.onBack}>Back</Button>}
      outcome={why} marks={marks} source={source ?? master} foot={children}>
      {frame.head}
      <div className="ls-kicker">{kicker}</div>
    </TrainerView>
  );
}
