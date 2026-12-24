import { vetoed, type Claim } from './extract';
import { NEGATABLE, type ClaimResult } from './check';

export type PolicyName = 'course' | 'chat';

export interface Policy {
  name: PolicyName;

  skip(claim: Claim, sentence: string, hasBoardRef: boolean): boolean;

  settle(claim: Claim, r: ClaimResult): 'pass' | 'fail';
}

export const COURSE: Policy = {
  name: 'course',

  skip: (claim, sentence) => claim.kind !== 'eval' && vetoed(sentence, claim.span[0], claim.raw.length),
  settle: (_claim, r) => (r.verdict === 'fail' ? 'fail' : 'pass'),
};

export const CHAT: Policy = {
  name: 'chat',
  skip: (claim, _sentence, hasBoardRef) => !hasBoardRef && claim.scope !== 'actual',
  settle: (claim, r) => {
    if (r.verdict === 'unknown') return 'fail';
    if (claim.scope === 'negated' && NEGATABLE.has(claim.kind) && !r.pre) return r.verdict === 'pass' ? 'fail' : 'pass';
    return r.verdict;
  },
};

export const POLICIES: Record<PolicyName, Policy> = { course: COURSE, chat: CHAT };
