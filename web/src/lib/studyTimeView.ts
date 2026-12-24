import { fmtStudyDuration } from '../../../shared/study';

const MIN = 60_000;

export function trackedPhrase(trackedMs: number, estimatedMs: number): string {
  if (trackedMs > 0) return fmtStudyDuration(trackedMs);
  return estimatedMs >= MIN ? 'nothing tracked' : 'nothing';
}

export function spentTip(label: string, trackedMs: number, estimatedMs: number, estSep = ', about '): string {
  return `${label}: ${trackedPhrase(trackedMs, estimatedMs)}`
    + (estimatedMs >= MIN ? `${estSep}${fmtStudyDuration(estimatedMs)} estimated` : '');
}

export interface SplitRow { key: string; label: string; trackedMs: number; estimatedMs: number }
export interface SplitScale { max: number; total: number }

export function splitScale(rows: ReadonlyArray<Pick<SplitRow, 'trackedMs' | 'estimatedMs'>>): SplitScale {
  return {
    max: Math.max(...rows.map((r) => r.trackedMs + r.estimatedMs), 1),
    total: rows.reduce((s, r) => s + r.trackedMs, 0),
  };
}
