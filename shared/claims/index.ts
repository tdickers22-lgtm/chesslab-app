import { Chess } from 'chess.js';
import { sentences, chatSentences } from './tokens';
import {
  extractChatClaims, extractEvalClaims, existenceClaims, staticGeometryClaims, lineMembershipClaims,
  geometryClaims, moveAttackClaims, checkMarkClaims, vetoScope, type Claim, type ClaimKind, type ClaimScope, type LegacyEvalKind,
} from './extract';
import { checkClaim, holdsOn, legacyEvalTruth, newSentenceState, type ClaimContext, type ClaimResult, type Fact } from './check';
import { CHAT, COURSE, type Policy, type PolicyName } from './policy';
import type { Verdict } from './evalBands';

export * from './tokens';
export * from './geometry';
export * from './extract';
export * from './check';
export * from './evalBands';
export * from './policy';
export {
  replay, replayAnywhere, playableFrom, refineByMoveNumbers, classifyRun, sanSameMove,
  type GameLine, type Binding, type BindStrength, type ReplayResult, type ReplayStep, type RunContext,
} from './replay';

export type SentenceLabel = 'checked' | 'general' | 'dropped';

export interface ClaimRow {
  kind: ClaimKind;
  raw: string;
  scope: ClaimScope;
  verdict: Verdict;

  counted: 'pass' | 'fail' | 'skipped';
  reason: string;
  oracle: string;
}

export interface SentenceReport {
  text: string;
  start: number;
  end: number;
  label: SentenceLabel;
  claims: ClaimRow[];

  reasons: string[];
}

export interface GateReport {
  policy: PolicyName;
  sentences: SentenceReport[];

  kept: string;
  counts: Record<SentenceLabel, number>;
}

export function claimsFor(sentence: string, ctx: ClaimContext, policy: Policy): Claim[] {
  if (policy.name === 'chat') {

    const stat = staticGeometryClaims(sentence).map((c) => ({ ...c, scope: vetoScope(sentence, c.span[0], c.raw.length) }));
    const out = [...extractChatClaims(sentence, { userColor: ctx.userColor, results: ctx.lesson }), ...stat];

    return [...out.filter((c) => c.kind === 'move'), ...out.filter((c) => c.kind !== 'move').sort((a, b) => a.span[0] - b.span[0])];
  }
  const out: Claim[] = [...staticGeometryClaims(sentence), ...lineMembershipClaims(sentence)];
  if (ctx.about?.fen) {
    if (!ctx.about.fens?.length) out.push(...existenceClaims(sentence));
    out.push(...geometryClaims(sentence), ...moveAttackClaims(sentence), ...checkMarkClaims(sentence), ...extractEvalClaims(sentence));
  }
  return out;
}

const TB_CATEGORY: Record<number, string> = { 2: 'win', 1: 'cursed-win', 0: 'draw', [-1]: 'blessed-loss', [-2]: 'loss' };

export function checkCourseClaim(claim: Claim, ctx: ClaimContext): ClaimResult {
  const fens = [ctx.about?.fen, ...(ctx.about?.fens ?? [])].filter((f): f is string => !!f);
  switch (claim.kind) {
    case 'static-geometry': return { verdict: 'fail', reason: 'the piece cannot reach that square on ANY board', oracle: 'empty board geometry' };
    case 'line-membership': return { verdict: 'fail', reason: 'that square is not on the named line', oracle: 'board geometry' };
    case 'piece-existence': case 'geometry': case 'move-attack': case 'check': {
      const boards: Chess[] = [];
      for (const f of fens) { try { boards.push(new Chess(f)); } catch {  } }
      if (!boards.length) return { verdict: 'unknown', reason: 'no position', oracle: 'none' };
      return boards.some((c) => holdsOn(claim, c))
        ? { verdict: 'pass', reason: 'holds on a candidate board', oracle: 'chess.js' }
        : { verdict: 'fail', reason: `${claim.kind} does not hold in the bound position`, oracle: 'chess.js' };
    }
    case 'eval': {
      const fen = ctx.about?.fen;
      if (!fen) return { verdict: 'unknown', reason: 'no position', oracle: 'none' };
      const key = fen.split(' ').slice(0, 4).join(' ');
      const same = (f: string) => f.split(' ').slice(0, 4).join(' ') === key;
      const tbf = ctx.facts.find((f) => f.type === 'tb' && same(f.fen)) as Extract<Fact, { type: 'tb' }> | undefined;
      const evf = ctx.facts.find((f) => f.type === 'eval' && same(f.fen)) as Extract<Fact, { type: 'eval' }> | undefined;
      const tb = tbf ? TB_CATEGORY[tbf.wdl] : null;
      const cp = tb ? null : evf?.whiteCp ?? null;
      if (!tb && cp === null) return { verdict: 'unknown', reason: 'no engine or tablebase result', oracle: 'none' };
      const kind = (claim.detail?.legacy ?? claim.value) as LegacyEvalKind;
      const truth = legacyEvalTruth({ kind, side: claim.side === 'w' ? 'white' : claim.side === 'b' ? 'black' : null }, fen, tb, cp);
      return truth ? { verdict: 'fail', reason: truth, oracle: tb ? 'tablebase' : 'engine' } : { verdict: 'pass', reason: 'consistent with the engine', oracle: tb ? 'tablebase' : 'engine' };
    }
  }
  return { verdict: 'unknown', reason: `the course rule does not read ${claim.kind}`, oracle: 'none' };
}

export function checkText(text: string, ctx: ClaimContext, policy: Policy = CHAT): GateReport {
  const out: SentenceReport[] = [];
  for (const s of (policy.name === 'chat' ? chatSentences : sentences)(text)) {
    const st = newSentenceState(s.text);
    const rows: ClaimRow[] = [];
    let failed = false, checked = false;
    for (const c of claimsFor(s.text, ctx, policy)) {
      const base = { kind: c.kind, raw: c.raw, scope: c.scope };
      if (policy.skip(c, s.text, st.hasBoardRef)) {
        rows.push({ ...base, verdict: 'unknown', counted: 'skipped', reason: `vetoed (${c.scope})`, oracle: 'none' });
        continue;
      }
      const r = policy.name === 'course' ? checkCourseClaim(c, ctx) : checkClaim(c, ctx, st);
      const counted = policy.settle(c, r);
      rows.push({ ...base, verdict: r.verdict, counted, reason: r.reason, oracle: r.oracle });
      checked = true;
      if (counted === 'fail') failed = true;
    }
    const label: SentenceLabel = failed ? 'dropped' : checked ? 'checked' : 'general';
    out.push({
      text: s.text, start: s.start, end: s.end, label, claims: rows,
      reasons: rows.filter((r) => r.counted === 'fail').map((r) => `${r.kind} "${r.raw}": ${r.verdict === 'unknown' ? 'unbacked, ' : ''}${r.reason}`),
    });
  }
  const counts: Record<SentenceLabel, number> = { checked: 0, general: 0, dropped: 0 };
  for (const s of out) counts[s.label]++;
  return { policy: policy.name, sentences: out, kept: out.filter((s) => s.label !== 'dropped').map((s) => s.text).join(' '), counts };
}

