import { db } from '../db/index';
import { readPrefs } from '../prefs';
import type { CardData } from './store';
import type { Color } from './tree';

export interface DeckCard { id: number; ref: string; fen: string; due: number; reps: number; data: CardData }
interface Row { id: number; ref: string; fen: string; due: number; reps: number; data: string }

const parse = (r: Row): DeckCard | null => { try { const data = JSON.parse(r.data) as CardData; return { ...r, data: { ...data, moves: data.moves ?? [{ move: data.uci, san: data.san }], n: data.n ?? 0 } }; } catch { return null; } };
const midnight = (now: number): number => new Date(now).setHours(0, 0, 0, 0);

export function openingCards(color?: Color): DeckCard[] {
  return (db.prepare("SELECT id, ref, fen, due, reps, data FROM srs_cards WHERE kind = 'opening' AND COALESCE(retired, 0) = 0 AND ref LIKE ?").all(`${color ?? ''}%`) as Row[])
    .map(parse).filter((c): c is DeckCard => !!c && c.ref.startsWith(`${c.data.color}|`));
}
export function newLeft(now = Date.now()): number {
  const had = db.prepare("SELECT COUNT(*) FROM srs_cards WHERE kind = 'opening' AND introduced_at >= ?").pluck().get(midnight(now)) as number;
  return Math.max(0, readPrefs().prefs['openings.newPerDay'] - had);
}

export function dueOpenings(now = Date.now()): DeckCard[] {
  const all = openingCards().filter((c) => c.due <= now).sort((a, b) => b.data.n - a.data.n || a.id - b.id);
  const fresh = new Set(all.filter((c) => c.reps === 0).slice(0, newLeft(now)));
  return all.filter((c) => c.reps > 0 || fresh.has(c));
}
export const countOpeningsDue = (now = Date.now()): number => dueOpenings(now).length;
