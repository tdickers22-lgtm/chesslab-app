import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Chess } from 'chess.js';
import type { OpeningsStatus } from '../../../../shared/openings';
import { api } from '../../lib/api';
import { moveName } from '../../lib/settings';
import type { Frame } from '../../trainer/trainer';
import { lineText } from '../../ui/Moves';

export type Color = 'white' | 'black';
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const sideName = (c: Color): string => (c === 'white' ? 'White' : 'Black');
export const pct = (v: number): string => `${Math.round(100 * v)}%`;
export const gamesText = (n: number): string => `${n} ${n === 1 ? 'game' : 'games'}`;
export const either = (xs: readonly string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`);
export const names = (sans: readonly string[]): string => either(sans.map(moveName));

export const pathText = (path: string[]): string => (path.length ? lineText(path) : 'The first move of the game');

export function framesOf(path: readonly string[]): Frame[] {
  const c = new Chess(), out: Frame[] = [{ fen: START_FEN }];
  for (const san of path) { try { const m = c.move(san); out.push({ fen: c.fen(), san: m.san, last: [m.from, m.to] }); } catch { break; } }
  return out;
}
export function ucisOf(path: readonly string[]): string[] {
  const c = new Chess(), out: string[] = [];
  for (const san of path) { try { const m = c.move(san); out.push(m.from + m.to + (m.promotion ?? '')); } catch { break; } }
  return out;
}
export const linesHref = (color: Color, path: readonly string[] = []): string => `/openings?s=lines&color=${color}${path.length ? `&m=${path.map(encodeURIComponent).join(',')}` : ''}`;
export const drillHref = (o: { color?: Color | null; line?: string | null; m?: readonly string[] }): string => {
  const q = [o.color && `color=${o.color}`, o.line && `line=${encodeURIComponent(o.line)}`, o.m?.length && `m=${o.m.map(encodeURIComponent).join(',')}`].filter(Boolean).join('&');
  return `/openings${q ? `?${q}` : ''}`;
};

export const busyLines = (s: OpeningsStatus): boolean => !s.hold && Math.max(s.games.white, s.games.black) >= s.need && (!s.built || s.looked.done < s.looked.of);
export function useStatus(): { s: OpeningsStatus | null; again: () => void } {
  const [s, set] = useState<OpeningsStatus | null>(null);
  const again = useCallback(() => { api<OpeningsStatus>('/repertoire/status').then(set).catch(() => {  }); }, []);
  useEffect(again, [again]);
  const wait = !!s && busyLines(s);
  useEffect(() => { if (!wait) return; const t = window.setInterval(() => { if (document.visibilityState === 'visible') again(); }, 6_000); return () => window.clearInterval(t); }, [wait, again]);
  return { s, again };
}

export function StatusNote({ s, color }: { s: OpeningsStatus | null; color?: Color }): ReactNode {
  if (!s) return null;
  const few = (color ? [color] : ['white', 'black'] as const).filter((c) => s.games[c] < s.need && !s.lines[c]);
  if (few.length) {
    return (
      <p className="ui-muted" role="status">
        Your lines are made from your rated rapid and blitz games, by themselves, as soon as there are {s.need} {few.length > 1 ? 'with each colour' : `as ${sideName(few[0])}`}. You have {few.map((c) => `${s.games[c]} as ${sideName(c)}`).join(' and ')}.
      </p>
    );
  }
  if (!busyLines(s)) return null;
  if (!s.built) return <p className="ui-muted" role="status">Your lines are being made from your games. It takes a few seconds.</p>;
  return <p className="ui-muted" role="status">Stockfish has looked at {s.looked.done} of {s.looked.of} positions of your openings. New ones join the drill as it goes on.</p>;
}
