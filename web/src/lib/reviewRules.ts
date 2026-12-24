import type { MoveTree } from './moveTree';
import { replyIdeaSan } from '../../../shared/chess/replyIdea';
import { MODEL } from '../../../shared/parity/model';
import { pointsLost, type Rating } from '../../../shared/parity/expected';

export interface MomentState {
  visited: boolean;
  tries: number;
  found: boolean;
  shown: boolean;
  asked: boolean;
}
export const freshMoment = (): MomentState => ({ visited: false, tries: 0, found: false, shown: false, asked: false });

export const answered = (s: MomentState | undefined) => !!s && (s.tries > 0 || s.shown || s.asked || s.found);

export function positionKey(fen: string): string {
  const f = fen.trim().split(/\s+/);
  return [f[0], f[1] ?? 'w', f[2] ?? '-'].join(' ');
}

export function lockedMoment<M extends { ply: number; fenBefore: string }>(
  moments: readonly M[],
  states: Readonly<Record<number, MomentState | undefined>>,
  at: { fen: string | null; gamePly: number | null },
): M | null {
  const key = at.fen ? positionKey(at.fen) : null;
  for (const m of moments) {
    if (answered(states[m.ply])) continue;
    if (at.gamePly !== null && at.gamePly === m.ply - 1) return m;
    if (key !== null && positionKey(m.fenBefore) === key) return m;
  }
  return null;
}

export function findItFirstHidden(o: { locked: boolean; tryStatus: 'ready' | 'checking' | 'result' | null }): boolean {
  return o.locked || (o.tryStatus !== null && o.tryStatus !== 'result');
}

export interface PlaybackIds { from: string; ids: readonly string[] }

export function playbackIntact(tree: MoveTree, p: PlaybackIds): boolean {
  return !!tree.nodes[p.from] && p.ids.every((id) => !!tree.nodes[id]);
}

export interface PlayedLine extends PlaybackIds { next: number; playing: boolean }

export function autoplayNext(tree: MoveTree, p: PlayedLine, currentId: string): string | null {
  if (!p.playing || p.next < 0 || p.next >= p.ids.length) return null;
  const expect = p.next === 0 ? p.from : p.ids[p.next - 1];
  if (currentId !== expect) return null;
  const id = p.ids[p.next];
  return tree.nodes[id] ? id : null;
}

export function lineBarShown(tree: MoveTree, p: PlayedLine | null, currentId: string): boolean {
  if (!p) return false;
  if (p.playing) return true;
  const n = tree.nodes[currentId];
  return !!n && !n.game && p.ids.includes(currentId);
}

export function landVerdict<T extends { ply: number }>(shown: T | null, verdict: T, o: { sameRun: boolean; momentPly: number | null }): T | null {
  if (o.sameRun) return verdict;
  if (o.momentPly !== verdict.ply || shown !== null) return shown;
  return verdict;
}

export function numberedLine(nodes: ReadonlyArray<{ moveNo: number; mover: 'w' | 'b' | null; san: string | null }>): string {
  return nodes.map((n, i) => {
    const san = n.san ?? '';
    if (n.mover === 'w') return `${n.moveNo}.${san}`;
    return i === 0 ? `${n.moveNo}...${san}` : san;
  }).join(' ');
}

export function gradeTry(j: { bestCp: number | null; playedCp: number | null; bestUci: string | null }, uci: string, rating: Rating): 'best' | 'equal' | 'good' | 'refused' | null {
  if (j.bestUci === uci) return 'best';
  if (j.bestCp === null || j.playedCp === null) return null;
  const loss = pointsLost(j.bestCp, j.playedCp, rating);
  return loss < MODEL.lines.excellent ? 'equal' : loss < MODEL.lines.inaccuracy ? 'good' : 'refused';
}

export const TRY_ES_AGREE = 0.03;

export function tryWinChances(momentEsBefore: number | null, judge: { esBest: number | null; esTry: number | null }): { esBest: number | null; esTry: number | null } {
  const { esBest, esTry } = judge;
  if (esTry === null || esBest === null || momentEsBefore === null || !Number.isFinite(momentEsBefore)) return { esBest, esTry };
  const agree = Math.min(TRY_ES_AGREE, (esBest - esTry) / 2);
  if (Math.abs(momentEsBefore - esBest) <= agree) return { esBest: momentEsBefore, esTry };
  return { esBest, esTry };
}

export function recheckText(verified: boolean, waiting: string | null | undefined): string {
  if (verified) return '';
  if (!waiting) return ', being checked again';
  if (/^Load /.test(waiting)) return ', being checked again, waiting: the computer is busy';
  if (/recording/i.test(waiting)) return ', being checked again, waiting: a recording is running';
  if (/Spar/i.test(waiting)) return ', being checked again, waiting: a Spar game is running';
  return ', being checked again, waiting: another engine job is running';
}

export function loadErrorText(err: unknown): { text: string; retry: boolean } {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (/^404\b/.test(msg)) return { text: 'This game is not in your library. The link may be old.', retry: false };
  return { text: 'The game could not load.', retry: true };
}

export function variationMoveNote(label: string, his: boolean): string {
  return `${label}, ${his ? 'your move' : 'line move'}`;
}

export function reportEmptyText(o: { analyzed: boolean; analysing: boolean }): string {
  if (o.analysing) return 'Accuracy for both sides comes when the analysis finishes.';
  if (!o.analyzed) return 'No accuracy yet: the game is not analysed.';
  return 'No accuracy: the game is too short to measure.';
}

export const gameRatingText = (r: { estimate: number } | null): string => (r ? r.estimate.toLocaleString('en-US') : 'none');

export const withoutDepth = (text: string): string => text.replace(/,? \(depth \d+\)|,? at depth \d+/g, '');

export function nextOfLabel<M extends { ply: number; cls: string; mine: boolean }>(moves: readonly M[], cls: string, mine: boolean, activePly: number | null): M | null {
  const list = moves.filter((m) => m.mine === mine && m.cls === cls);
  return list.find((m) => m.ply > (activePly ?? 0)) ?? list[0] ?? null;
}

const numberIn = (fen: string, san: string) => { const f = fen.split(' '); return `${f[5] ?? 1}${f[1] === 'b' ? '...' : '.'}${san}`; };

export function momentWhy(m: {
  kind: 'mine' | 'missed'; fenAfter: string; refutation: readonly string[]; refutationForced: number; materialDelta: number;
}): string {
  const reply = m.refutation[0];
  const chance = m.kind === 'missed' ? 'Your opponent had just given you a chance. ' : '';
  if (!reply) return chance.trim();
  const at = numberIn(m.fenAfter, reply);
  if (reply.endsWith('#')) return `${chance}Allows ${at.replace('#', '')} mate.`;
  const line = m.refutation;
  if (line[line.length - 1].endsWith('#') && line.length % 2 === 1 && m.refutationForced >= line.length) return `${chance}Allows ${at} and mate in ${(line.length + 1) / 2}.`;

  const idea = replyIdeaSan(m.fenAfter, line);
  const lost = Math.round(-m.materialDelta);
  if (lost >= 1) return `${chance}Allows ${at}${idea ? `, ${idea},` : ''} and loses ${lost} ${lost === 1 ? 'point' : 'points'} of material.`;
  if (idea) return `${chance}Allows ${at}, ${idea}.`;
  return `${chance}The best answer is ${at}.`;
}

export function refusedText(san: string, fen: string, reply: string | null, idea: string | null | undefined): string {
  if (!reply) return `Not ${san}.`;
  const side = fen.split(' ')[1] === 'b' ? 'Black' : 'White';
  if (reply.endsWith('#')) return `Not ${san}. ${side} mates with ${numberIn(fen, reply).replace('#', '')}.`;
  return `Not ${san}. ${side} has ${numberIn(fen, reply)}${idea ? `, ${idea}` : ''}.`;
}
