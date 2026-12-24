import { api } from '../../lib/api';
import { NO_SET, parseSet, setQuery, type PuzzleSet } from '../../../../shared/puzzleSet';

export interface SavedSet { id: number; name: string; spec: string; used_ts: number | null }
const FIELDS = ['theme', 'opening', 'min', 'max', 'offset', 'color', 'moves', 'phase', 'men', 'pop', 'pool'];
const KEY = 'chesslab.puzzles.set';

export const rememberSet = (s: PuzzleSet): void => { try { localStorage.setItem(KEY, setQuery(s)); } catch {  } };
const remembered = (): PuzzleSet => { try { return parseSet(new URLSearchParams(localStorage.getItem(KEY) ?? '')); } catch { return NO_SET; } };

export const setFor = (q: URLSearchParams): PuzzleSet => (q.has('block') || FIELDS.some((f) => q.has(f)) ? parseSet(q) : remembered());

export const savedSets = (): Promise<SavedSet[]> => api<{ sets: SavedSet[] }>('/puzzles/sets').then((r) => r.sets);
export const saveSet = (name: string, s: PuzzleSet): Promise<SavedSet[]> => api<{ sets: SavedSet[] }>('/puzzles/sets', { json: { name, spec: setQuery(s) } }).then((r) => r.sets);
export const dropSet = (id: number): Promise<SavedSet[]> => api<{ sets: SavedSet[] }>(`/puzzles/sets/${id}`, { method: 'DELETE' }).then((r) => r.sets);
