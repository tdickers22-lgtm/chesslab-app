import { useEffect, useState } from 'react';
import { setPlayer } from '../../../shared/identity';
import { api } from './api';

export interface PlayerView {

  app: boolean;
  name: string;
  names: string[];
  import: { running: boolean; left: number | null; total: number; games: number; error: string | null };

  analysed: number;

  starter: number;
}
export interface FoundPlayer { name: string; ratings: { rapid: number | null; blitz: number | null; bullet: number | null } }

let known: PlayerView | null = null;
const listeners = new Set<(p: PlayerView) => void>();

function take(p: PlayerView): PlayerView {
  known = p;
  setPlayer(p.names);
  listeners.forEach((l) => l(p));
  return p;
}
export const loadPlayer = async (): Promise<PlayerView> => take(await api<PlayerView>('/player'));
export const lookPlayer = (name: string): Promise<FoundPlayer> => api(`/player/look?name=${encodeURIComponent(name)}`);
export const choosePlayer = async (name: string): Promise<PlayerView> => take(await api<PlayerView>('/player', { json: { name } }));

export const currentPlayer = (): PlayerView | null => known;
export function usePlayer(): PlayerView | null {
  const [p, set] = useState(known);
  useEffect(() => { listeners.add(set); if (known) set(known); return () => { listeners.delete(set); }; }, []);
  return p;
}
