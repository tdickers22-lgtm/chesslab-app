import { getMeta, setMeta } from '../db/index';
import { Chess } from 'chess.js';
import type { Color } from '../../shared/types';
import type { OpenSpar, SparFrom } from '../../shared/spar';

const KEY = 'spar_open';

export interface SavedSpar {
  gameId: number; ts: number; tc: string; color: Color; engineElo: number;

  near: boolean;
  from: SparFrom; name: string | null;

  start: string | null;
  moves: string[];
  clock: { w: number; b: number };
  themes: string[]; exercised: Record<string, number>;

  lines: string[][];
}

export const saveSpar = (s: SavedSpar): void => setMeta(KEY, JSON.stringify(s));
export const dropSpar = (): void => { if (getMeta(KEY)) setMeta(KEY, ''); };
export function savedSpar(): SavedSpar | null {
  try {
    const s = JSON.parse(getMeta(KEY) || 'null') as SavedSpar | null;
    return s && Number.isInteger(s.gameId) && Array.isArray(s.moves) && s.clock ? s : null;
  } catch { return null; }
}

export function replay(s: Pick<SavedSpar, 'start' | 'moves'>): Chess {
  const c = s.start ? new Chess(s.start) : new Chess();
  for (const u of s.moves) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  return c;
}

export function openSpar(): OpenSpar | null {
  const s = savedSpar();
  if (!s?.moves.length) return null;
  try {
    return { gameId: s.gameId, ts: s.ts, color: s.color, engineElo: Math.round(s.engineElo), plies: s.moves.length, fen: replay(s).fen(), name: s.name, clock: { white: s.clock.w, black: s.clock.b }, tc: s.tc };
  } catch { return null; }
}
