import { expectedScore } from '../winprob';

export type EvalBand = 'winning' | 'clearlyBetter' | 'better' | 'equal' | 'losing' | 'drawn';
export type Verdict = 'pass' | 'fail' | 'unknown';

export interface EvalEvidence {

  whiteCp?: number | null;

  mateFor?: 1 | -1 | null;

  tbWhite?: -2 | -1 | 0 | 1 | 2 | null;
  depth?: number;
  men?: number;

  source?: string;
}

const BANDS: Record<Exclude<EvalBand, 'drawn'>, { pass: (e: number) => boolean; fail: (e: number) => boolean }> = {
  winning: { pass: (e) => e >= 0.85, fail: (e) => e < 0.65 },
  clearlyBetter: { pass: (e) => e >= 0.7, fail: (e) => e < 0.55 },
  better: { pass: (e) => e >= 0.55, fail: (e) => e < 0.45 },
  equal: { pass: (e) => e >= 0.42 && e <= 0.58, fail: (e) => e < 0.3 || e > 0.7 },
  losing: { pass: (e) => e <= 0.15, fail: (e) => e > 0.35 },
};

export function whiteExpected(ev: EvalEvidence): number | null {
  if (ev.tbWhite != null) return ev.tbWhite > 0 ? 1 : ev.tbWhite < 0 ? 0 : 0.5;
  if (ev.mateFor) return ev.mateFor > 0 ? 1 : 0;
  if (ev.whiteCp == null) return null;
  return expectedScore(ev.whiteCp);
}

export function judgeEval(band: EvalBand, side: 'w' | 'b' | null, ev: EvalEvidence): { verdict: Verdict; reason: string } {
  const ew = whiteExpected(ev);
  if (ew === null) return { verdict: 'unknown', reason: 'no engine or tablebase result for this position' };
  const tag = ev.tbWhite != null ? 'tablebase' : ev.mateFor ? 'engine mate score' : `engine ${(ev.whiteCp! / 100).toFixed(2)} at depth ${ev.depth ?? '?'}`;
  if (band === 'drawn') {
    if (ev.tbWhite != null) return ev.tbWhite === 0
      ? { verdict: 'pass', reason: 'tablebase: draw' }
      : { verdict: 'fail', reason: `tablebase: ${ev.tbWhite > 0 ? 'White' : 'Black'} wins` };
    if (ev.mateFor) return { verdict: 'fail', reason: 'engine finds a forced mate' };
    const cp = ev.whiteCp!;
    if (Math.abs(cp) <= 30 && (ev.depth ?? 0) >= 18 && (ev.men ?? 0) >= 8) return { verdict: 'pass', reason: `${tag}, within 0.30 of zero` };
    if (ew < 0.3 || ew > 0.7) return { verdict: 'fail', reason: `${tag}: not a draw` };
    return { verdict: 'unknown', reason: `${tag}: a draw needs the tablebase or a deep search with 8 or more men` };
  }
  const e = side === 'b' ? 1 - ew : band === 'equal' ? ew : ew;
  const b = BANDS[band];
  if (b.pass(e)) return { verdict: 'pass', reason: `${tag}, expected score ${e.toFixed(2)} for ${side === 'b' ? 'Black' : side === 'w' ? 'White' : 'White'}` };
  if (b.fail(e)) return { verdict: 'fail', reason: `${tag}, expected score ${e.toFixed(2)} for ${side === 'b' ? 'Black' : 'White'} does not fit "${band}"` };
  return { verdict: 'unknown', reason: `${tag}, expected score ${e.toFixed(2)} is in the gray zone for "${band}"` };
}

export const EVAL_WORDS: Array<[RegExp, EvalBand]> = [
  [/^(?:completely |totally |simply |clearly |now |objectively |already )?(?:winning|won|decisive(?:ly better)?)$/i, 'winning'],
  [/^(?:clearly|much|significantly|far|considerably) better$/i, 'clearlyBetter'],
  [/^(?:slightly |a bit |a little |somewhat |now |objectively )?better$/i, 'better'],
  [/^(?:completely |totally |simply |clearly |now |objectively |already )?(?:lost|losing)$/i, 'losing'],
];
