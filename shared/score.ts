import { expectedScore } from './winprob';
import { pointsLost, type Rating } from './parity/expected';

export type Wdl = -2 | -1 | 0 | 1 | 2;

export type Score =

  | { k: 'cp'; cp: number }

  | { k: 'mate'; n: number; sign: 1 | -1 }

  | { k: 'tb'; wdl: Wdl; dtz?: number | null };

export const MATE_SCORE = 10_000;
export const MATE_BAND_MIN = 9_000;
export const TB_BAND_MIN = 15_000;

export const TB_SCORE = 20_000;

export const CP_CLAMP = 1_000;

export function clampCp(x: number, lim: number = CP_CLAMP): number {
  return Math.max(-lim, Math.min(lim, x));
}

export function decodeStored(x: number): Score {
  if (!Number.isFinite(x)) throw new TypeError(`decodeStored: not a finite score: ${x}`);
  const a = Math.abs(x);
  const sign: 1 | -1 = x < 0 ? -1 : 1;
  if (a >= TB_BAND_MIN) return { k: 'tb', wdl: sign === 1 ? 2 : -2 };
  if (a >= MATE_BAND_MIN && a <= MATE_SCORE) return { k: 'mate', n: Math.round(MATE_SCORE - a), sign };

  return { k: 'cp', cp: x };
}

export function encodeStored(s: Score): number {
  switch (s.k) {
    case 'cp': return Math.round(clampCp(s.cp, MATE_BAND_MIN - 1));
    case 'mate': return s.sign * (MATE_SCORE - Math.max(0, Math.round(s.n)));
    case 'tb': return s.wdl === 2 ? TB_SCORE : s.wdl === -2 ? -TB_SCORE : 0;
  }
}

export interface TbProbe { category: string; dtz?: number | null }

const WDL_OF: Record<string, Wdl> = {
  win: 2, 'maybe-win': 2, 'cursed-win': 1, draw: 0, 'blessed-loss': -1, 'maybe-loss': -2, loss: -2,
};

export function fromEngine(ev: { cp: number | null; mate: number | null }, tbProbe?: TbProbe | null): Score {
  const wdl = tbProbe ? WDL_OF[tbProbe.category] : undefined;
  if (wdl !== undefined) return { k: 'tb', wdl, dtz: tbProbe!.dtz ?? null };
  if (ev.mate !== null && ev.mate !== undefined) {

    return { k: 'mate', n: Math.abs(ev.mate), sign: ev.mate > 0 ? 1 : -1 };
  }
  const cp = ev.cp ?? 0;
  if (Math.abs(cp) >= TB_BAND_MIN) return { k: 'tb', wdl: cp > 0 ? 2 : -2 };
  return { k: 'cp', cp };
}

export function negate(s: Score): Score {
  switch (s.k) {
    case 'cp': return { k: 'cp', cp: -s.cp };
    case 'mate': return { k: 'mate', n: s.n, sign: s.sign === 1 ? -1 : 1 };
    case 'tb': return { ...s, wdl: -s.wdl as Wdl };
  }
}

export function statCp(s: Score, lim: number = CP_CLAMP): number {
  switch (s.k) {
    case 'cp': return clampCp(s.cp, lim);
    case 'mate': return s.sign * lim;
    case 'tb': return s.wdl === 2 ? lim : s.wdl === -2 ? -lim : 0;
  }
}

export function scoreExpected(s: Score): number {
  switch (s.k) {
    case 'cp': return expectedScore(s.cp);
    case 'mate': return expectedScore(s.sign * MATE_SCORE);
    case 'tb': return s.wdl === 2 ? expectedScore(TB_SCORE) : s.wdl === -2 ? expectedScore(-TB_SCORE) : expectedScore(0);
  }
}

export function isMateAgainst(s: Score): boolean { return s.k === 'mate' && s.sign === -1; }
export function isMateFor(s: Score): boolean { return s.k === 'mate' && s.sign === 1; }
export function isWinning(s: Score): boolean { return s.k === 'mate' ? s.sign === 1 : s.k === 'tb' ? s.wdl === 2 : false; }

export function describeScore(s: Score): string {
  switch (s.k) {
    case 'cp': {
      const p = s.cp / 100;
      return `${p >= 0 ? '+' : ''}${p.toFixed(1)}`;
    }
    case 'mate':
      if (s.n === 0) return s.sign === 1 ? 'checkmate delivered, game over' : 'checkmated, game over';
      return s.sign === 1 ? `mate in ${s.n}` : `getting mated (in ${s.n})`;
    case 'tb':
      if (s.wdl === 2) return 'winning (tablebase)';
      if (s.wdl === -2) return 'losing (tablebase)';
      return 'drawn (tablebase)';
  }
}

export type MoveCost =
  | { kind: 'allowedMate'; es: number; cp: number }
  | { kind: 'missedMate'; es: number; cp: number }
  | { kind: 'lostTbWin'; es: number; cp: number }
  | { kind: 'pawns'; es: number; cp: number; pawns: number };

export function moveCost(beforeStored: number, afterStored: number, rating?: Rating): MoveCost {
  const b = decodeStored(beforeStored);
  const a = decodeStored(afterStored);
  const es = rating === undefined ? Math.max(0, scoreExpected(b) - scoreExpected(a)) : pointsLost(encodeStored(b), encodeStored(a), rating);
  const cp = Math.max(0, statCp(b) - statCp(a));
  if (isMateAgainst(a) && !isMateAgainst(b)) return { kind: 'allowedMate', es, cp };
  if (isMateFor(b) && !isMateFor(a)) return { kind: 'missedMate', es, cp };
  if (b.k === 'tb' && b.wdl === 2 && !isWinning(a)) return { kind: 'lostTbWin', es, cp };
  return { kind: 'pawns', es, cp, pawns: cp / 100 };
}
