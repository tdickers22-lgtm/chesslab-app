import { MODEL } from './model';
import { expectedPoints } from './expected';
import { isReal, type Threat, type TrickyFacts } from './probe';

export const THREAT_GAIN = 0.15;

export const HOLDS = 0.10;
export const MAX_GOOD_ANSWERS = 2;

const real = (t: Threat | null | undefined, after: number, rating: number): boolean => !!t && t.themes.length > 0 && expectedPoints(t.cp, rating) - after >= THREAT_GAIN;

interface At { loss: number; after: number; rating: number }
const threatens = (f: TrickyFacts, m: At) => real(f.threat, m.after, m.rating) && !f.old;
const offers = (f: TrickyFacts, m: At) => isReal(f.offer, m.rating);

const poisoned = (f: TrickyFacts, m: At) => offers(f, m) && expectedPoints(f.offer!.cp, m.rating) - m.after >= HOLDS;

function few(f: TrickyFacts, m: At): boolean {
  const e = (f.answers ?? []).map((cp) => expectedPoints(cp, m.rating)), good = e.filter((x) => x - Math.min(...e) < HOLDS).length;
  return e.length > 0 && good <= MAX_GOOD_ANSWERS && good * 3 <= (f.replies ?? 0);
}

export function mayBeTricky(f: TrickyFacts, m: At): boolean {
  if (f.plain || f.obvious) return false;
  if (f.offer !== undefined && !threatens(f, m) && !offers(f, m)) return false;
  return f.answers === undefined || few(f, m) || poisoned(f, m);
}

export function isTricky(f: TrickyFacts, m: At): boolean {
  if (m.loss < MODEL.lines.excellent || m.loss >= MODEL.lines.mistake || f.answers === undefined || !mayBeTricky(f, m)) return false;
  const threat = threatens(f, m);

  if (threat && real(f.bestThreat, m.after + m.loss, m.rating) && f.bestThreat!.themes.some((t) => f.threat!.themes.includes(t))) return false;
  return threat || !f.bestOffers;
}
