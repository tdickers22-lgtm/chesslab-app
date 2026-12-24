import { addMove, type MoveTree } from './moveTree';

const KEY = 'chesslab.board';

export const KEEP = 12;

const MAX_MOVES = 1_000;

type Ref = string | number;
export interface SavedBoard {
  moves: Array<[Ref, string]>;
  at: Ref;
  black: boolean;

  visit: string;
}

export const boardKey = (gameId: string | null, fen: string | null): string => (gameId ? `game:${gameId}` : fen ? `fen:${fen}` : 'plain');

export function saveBoard(tree: MoveTree, currentId: string, black: boolean, visit: string): SavedBoard {
  const moves: SavedBoard['moves'] = [];
  const ref = new Map<string, Ref>();
  const queue = [tree.root];
  for (let i = 0; i < queue.length; i++) {
    const n = tree.nodes[queue[i]];
    if (!n) continue;
    if (n.game) ref.set(n.id, n.id);
    else if (moves.length < MAX_MOVES && n.parent && n.uci && ref.has(n.parent)) { moves.push([ref.get(n.parent)!, n.uci]); ref.set(n.id, moves.length - 1); }
    queue.push(...n.children);
  }
  return { moves, at: ref.get(currentId) ?? tree.root, black, visit };
}

export function restoreBoard(base: MoveTree, saved: SavedBoard): { tree: MoveTree; at: string } {
  let tree = base;
  const ids: Array<string | null> = [];
  const idOf = (r: Ref): string | null => (typeof r === 'number' ? ids[r] ?? null : base.nodes[r] ? r : null);
  for (const [from, uci] of saved.moves) {
    const parent = idOf(from);
    const r = parent ? addMove(tree, parent, uci) : null;
    ids.push(r?.id ?? null);
    if (r) tree = r.tree;
  }
  return { tree, at: idOf(saved.at) ?? base.root };
}

interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }
const browser = (): Store | null => { try { return window.localStorage; } catch { return null; } };
const tab = (): Store | null => { try { return window.sessionStorage; } catch { return null; } };
type All = Array<[string, SavedBoard]>;

const ok = (x: unknown): x is [string, SavedBoard] => {
  const b = Array.isArray(x) && typeof x[0] === 'string' ? x[1] as SavedBoard | undefined : undefined;
  return !!b && Array.isArray(b.moves) && b.moves.every((m) => Array.isArray(m) && typeof m[1] === 'string') && (typeof b.at === 'string' || typeof b.at === 'number');
};
function all(store: Store | null): All {
  try { const v = JSON.parse(store?.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter(ok) : []; } catch { return []; }
}
const write = (store: Store | null, list: All) => { try { store?.setItem(KEY, JSON.stringify(list)); } catch {  } };

export const readBoard = (key: string, store = browser()): SavedBoard | null => all(store).find(([k]) => k === key)?.[1] ?? null;

export function keepBoard(key: string, board: SavedBoard | null, store = browser()): void {
  const list = all(store).filter(([k]) => k !== key);
  if (board) list.push([key, board]);
  while (list.length > KEEP) {
    const bare = list.findIndex(([k, b]) => k !== key && !b.moves.length);
    list.splice(Math.max(0, bare), 1);
  }
  write(store, list);
}

export function visitOf(key: string, address: string, session = tab()): string {
  if (key !== 'default') return key;
  let id: string | null = null;
  try {
    id = session?.getItem(`${KEY}.tab`) ?? null;
    if (!id) { id = Math.random().toString(36).slice(2); session?.setItem(`${KEY}.tab`, id); }
  } catch {  }
  return `${id ?? Math.random()}${address}`;
}
