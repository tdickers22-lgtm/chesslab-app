import { Chess } from 'chess.js';

export type Side = 'w' | 'b';

export interface TreeNode {
  id: string;
  parent: string | null;

  fen: string;

  uci: string | null;
  san: string | null;

  ply: number;

  mover: Side | null;

  moveNo: number;

  game: boolean;
  children: string[];
}

export interface MoveTree {
  root: string;
  nodes: Record<string, TreeNode>;

  seq: number;
}

export const ROOT_ID = 'g0';
export const gameNodeId = (ply: number) => `g${ply}`;

const normUci = (uci: string) => uci.slice(0, 4).toLowerCase() + (uci.length > 4 ? uci[4].toLowerCase() : '');

export function applyUci(fen: string, uci: string): { fen: string; san: string; uci: string; mover: Side; moveNo: number } | null {
  if (!/^[a-h][1-8][a-h][1-8][qrbnQRBN]?$/.test(uci)) return null;
  try {
    const c = new Chess(fen);
    const mover = c.turn() as Side;
    const moveNo = c.moveNumber();
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4].toLowerCase() : undefined });
    if (!m) return null;
    return { fen: c.fen(), san: m.san, uci: m.from + m.to + (m.promotion ?? ''), mover, moveNo };
  } catch { return null; }
}

export function createTree(startFen: string): MoveTree {
  const root: TreeNode = { id: ROOT_ID, parent: null, fen: startFen, uci: null, san: null, ply: 0, mover: null, moveNo: 0, game: true, children: [] };
  return { root: ROOT_ID, nodes: { [ROOT_ID]: root }, seq: 1 };
}

export function treeFromGame(startFen: string, ucis: readonly string[]): MoveTree {
  const tree = createTree(startFen);
  const nodes = tree.nodes;
  let prev = nodes[ROOT_ID];
  for (let i = 0; i < ucis.length; i++) {
    const r = applyUci(prev.fen, ucis[i]);
    if (!r) break;
    const id = gameNodeId(i + 1);
    nodes[id] = { id, parent: prev.id, fen: r.fen, uci: r.uci, san: r.san, ply: i + 1, mover: r.mover, moveNo: r.moveNo, game: true, children: [] };
    prev.children = [id];
    prev = nodes[id];
  }
  return tree;
}

export function gameLength(tree: MoveTree): number {
  let n = 0;
  while (tree.nodes[gameNodeId(n + 1)]) n++;
  return n;
}

export function addMove(tree: MoveTree, fromId: string, uci: string): { tree: MoveTree; id: string | null; created: boolean } {
  const parent = tree.nodes[fromId];
  if (!parent) return { tree, id: null, created: false };
  const want = normUci(uci);
  const existing = parent.children.find((c) => tree.nodes[c]?.uci === want);
  if (existing) return { tree, id: existing, created: false };
  const r = applyUci(parent.fen, want);
  if (!r) return { tree, id: null, created: false };
  const id = `n${tree.seq}`;
  const node: TreeNode = { id, parent: fromId, fen: r.fen, uci: r.uci, san: r.san, ply: parent.ply + 1, mover: r.mover, moveNo: r.moveNo, game: false, children: [] };
  return {
    tree: { root: tree.root, seq: tree.seq + 1, nodes: { ...tree.nodes, [fromId]: { ...parent, children: [...parent.children, id] }, [id]: node } },
    id,
    created: true,
  };
}

export function addLine(tree: MoveTree, fromId: string, ucis: readonly string[]): { tree: MoveTree; ids: string[] } {
  let t = tree;
  let at = fromId;
  const ids: string[] = [];
  for (const u of ucis) {
    const r = addMove(t, at, u);
    if (!r.id) break;
    t = r.tree;
    at = r.id;
    ids.push(r.id);
  }
  return { tree: t, ids };
}

export const parentOf = (tree: MoveTree, id: string): string | null => tree.nodes[id]?.parent ?? null;

export const nextOf = (tree: MoveTree, id: string): string | null => tree.nodes[id]?.children[0] ?? null;

export function pathTo(tree: MoveTree, id: string): string[] {
  const out: string[] = [];
  for (let n: TreeNode | undefined = tree.nodes[id]; n; n = n.parent ? tree.nodes[n.parent] : undefined) out.push(n.id);
  return out.reverse();
}

export function lineEnd(tree: MoveTree, id: string): string {
  let cur = id;
  for (let next = nextOf(tree, cur); next; next = nextOf(tree, cur)) cur = next;
  return cur;
}

export function gamePly(tree: MoveTree, id: string): number | null {
  const n = tree.nodes[id];
  return n && n.game ? n.ply : null;
}

export function branchPoint(tree: MoveTree, id: string): string {
  for (let n: TreeNode | undefined = tree.nodes[id]; n; n = n.parent ? tree.nodes[n.parent] : undefined) {
    if (n.game) return n.id;
  }
  return tree.root;
}

export function variationStart(tree: MoveTree, id: string): string | null {
  let n = tree.nodes[id];
  if (!n || n.game) return null;
  while (n.parent && !tree.nodes[n.parent].game) n = tree.nodes[n.parent];
  return n.id;
}

export function deleteVariation(tree: MoveTree, id: string): { tree: MoveTree; parent: string | null } {
  const n = tree.nodes[id];
  if (!n || n.game || !n.parent) return { tree, parent: null };
  const nodes = { ...tree.nodes };
  const drop = (x: string) => { for (const c of nodes[x]?.children ?? []) drop(c); delete nodes[x]; };
  drop(id);
  const p = nodes[n.parent];
  nodes[n.parent] = { ...p, children: p.children.filter((c) => c !== id) };
  return { tree: { ...tree, nodes }, parent: n.parent };
}

export function findByFen(tree: MoveTree, fen: string, prefer: readonly string[] = []): string | null {
  for (const id of prefer) if (tree.nodes[id]?.fen === fen) return id;
  let other: string | null = null;
  for (const n of Object.values(tree.nodes)) {
    if (n.fen !== fen) continue;
    if (n.game) return n.id;
    other ??= n.id;
  }
  return other;
}

export type VarToken =
  | { kind: 'move'; id: string; prefix: string }
  | { kind: 'open' }
  | { kind: 'close' };

export type MoveListItem =
  | { kind: 'row'; moveNo: number; white: string | null; black: string | null }
  | { kind: 'variations'; parent: string; lines: Array<{ start: string; tokens: VarToken[] }> };

function prefixOf(n: TreeNode, force: boolean): string {
  if (n.mover === 'w') return `${n.moveNo}.`;
  return force ? `${n.moveNo}...` : '';
}

function continuation(tree: MoveTree, posId: string, force: boolean, out: VarToken[]): void {
  let pos = tree.nodes[posId];
  let f = force;
  while (pos && pos.children.length) {
    const main = tree.nodes[pos.children[0]];
    out.push({ kind: 'move', id: main.id, prefix: prefixOf(main, f) });
    const alts = pos.children.slice(1);
    for (const a of alts) {
      out.push({ kind: 'open' });
      out.push({ kind: 'move', id: a, prefix: prefixOf(tree.nodes[a], true) });
      continuation(tree, a, false, out);
      out.push({ kind: 'close' });
    }
    f = alts.length > 0;
    pos = main;
  }
}

export function variationTokens(tree: MoveTree, startId: string): VarToken[] {
  const n = tree.nodes[startId];
  if (!n) return [];
  const out: VarToken[] = [{ kind: 'move', id: n.id, prefix: prefixOf(n, true) }];
  continuation(tree, startId, false, out);
  return out;
}

export function moveListLayout(tree: MoveTree): MoveListItem[] {
  const items: MoveListItem[] = [];
  let row: { kind: 'row'; moveNo: number; white: string | null; black: string | null } | null = null;
  const flush = () => { if (row) items.push(row); row = null; };
  let pos = tree.nodes[tree.root];
  while (pos && pos.children.length) {
    const main = tree.nodes[pos.children[0]];
    if (main.mover === 'w') {
      flush();
      row = { kind: 'row', moveNo: main.moveNo, white: main.id, black: null };
    } else if (row && row.white && !row.black && row.moveNo === main.moveNo) {
      row.black = main.id;
    } else {
      flush();
      row = { kind: 'row', moveNo: main.moveNo, white: null, black: main.id };
    }
    const alts = pos.children.slice(1);
    if (alts.length) {
      flush();
      items.push({ kind: 'variations', parent: pos.id, lines: alts.map((a) => ({ start: a, tokens: variationTokens(tree, a) })) });
    }
    pos = main;
  }
  flush();
  return items;
}
