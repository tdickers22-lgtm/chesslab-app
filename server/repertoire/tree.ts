import { Chess } from 'chess.js';
import { db } from '../db/index';

export type Color = 'white' | 'black';

export const START_FEN = new Chess().fen();

db.exec(
  `CREATE TABLE IF NOT EXISTS repertoire_moves (
     id INTEGER PRIMARY KEY,
     color TEXT, fen TEXT, move TEXT, san TEXT,
     parent_fen TEXT, source TEXT, created INTEGER
   )`,
);
db.exec('CREATE INDEX IF NOT EXISTS idx_rep_color ON repertoire_moves(color)');

export function posKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

export function colorChar(color: Color): 'w' | 'b' {
  return color === 'white' ? 'w' : 'b';
}

export function sideToMove(fen: string): Color {
  return fen.split(' ')[1] === 'w' ? 'white' : 'black';
}

export interface Applied { uci: string; san: string; fen: string; }

export function applyUci(fen: string, uci: string): Applied | null {
  try {
    const c = new Chess(fen);
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
    return { uci, san: m.san, fen: c.fen() };
  } catch {
    return null;
  }
}

export interface Edge { uci: string; san: string; fen: string; mine: boolean; }

export interface Repertoire {
  color: Color;

  nodes: Map<string, Edge[]>;
}

export function loadRepertoire(color: Color): Repertoire {
  const rows = db
    .prepare('SELECT fen, move, san FROM repertoire_moves WHERE color = ?')
    .all(color) as { fen: string; move: string; san: string }[];
  const nodes = new Map<string, Edge[]>();
  const mine = colorChar(color);
  for (const r of rows) {
    const key = posKey(r.fen);
    const arr = nodes.get(key) ?? [];
    if (arr.some((e) => e.uci === r.move)) continue;
    arr.push({ uci: r.move, san: r.san, fen: r.fen, mine: r.fen.split(' ')[1] === mine });
    nodes.set(key, arr);
  }
  return { color, nodes };
}

export interface HisNode {
  key: string;
  fen: string;
  uci: string;
  san: string;
  line: string[];
  reply: { uci: string; san: string } | null;
}

export interface Line {
  moves: { san: string; uci: string; mine: boolean }[];
  plies: number;
}

interface Traversal { hisNodes: HisNode[]; lines: Line[]; }

export function traverse(rep: Repertoire, maxPly = 24): Traversal {
  const hisNodes: HisNode[] = [];
  const lines: Line[] = [];
  const mineChar = colorChar(rep.color);

  const walk = (fen: string, path: { san: string; uci: string; mine: boolean }[], visited: Set<string>) => {
    const key = posKey(fen);
    const edges = rep.nodes.get(key);
    if (!edges || edges.length === 0 || path.length >= maxPly || visited.has(key)) {
      if (path.length) lines.push({ moves: path.slice(), plies: path.length });
      return;
    }
    visited.add(key);
    const iAmToMove = fen.split(' ')[1] === mineChar;
    for (const edge of edges) {
      const applied = applyUci(fen, edge.uci);
      if (!applied) continue;
      if (iAmToMove) {

        const reply = pickReply(rep, applied.fen);
        hisNodes.push({
          key, fen, uci: edge.uci, san: edge.san,
          line: path.map((p) => p.san),
          reply,
        });
      }
      walk(applied.fen, [...path, { san: edge.san, uci: edge.uci, mine: iAmToMove }], new Set(visited));
    }
  };

  walk(START_FEN, [], new Set());

  const seen = new Set<string>();
  const uniq = hisNodes.filter((h) => (seen.has(h.key) ? false : (seen.add(h.key), true)));
  return { hisNodes: uniq, lines };
}

export function pickReply(rep: Repertoire, oppFen: string): { uci: string; san: string } | null {
  const edges = rep.nodes.get(posKey(oppFen));
  if (!edges || edges.length === 0) return null;
  for (const e of edges) {
    const child = applyUci(oppFen, e.uci);
    if (child && rep.nodes.get(posKey(child.fen))) return { uci: e.uci, san: e.san };
  }
  return { uci: edges[0].uci, san: edges[0].san };
}

interface Tally { fen: string; moves: Map<string, { san: string; count: number }>; }

export interface SeedEdge { color: Color; fen: string; move: string; san: string; parentFen: string; }
export interface SeedResult { edges: SeedEdge[]; hisNodes: number; oppNodes: number; gamesUsed: number; }

export function seedFromGames(
  color: Color,
  opts: { maxPly?: number; hisSupport?: number; oppSupport?: number } = {},
): SeedResult {
  const maxPly = opts.maxPly ?? 12;
  const hisSupport = opts.hisSupport ?? 3;
  const oppSupport = opts.oppSupport ?? 3;
  const mineChar = colorChar(color);

  const games = db
    .prepare(
      `SELECT pgn FROM rated_games
       WHERE color = ? AND time_class IN ('rapid','blitz')
         AND result = 'win' AND ply_count >= 6`,
    )
    .all(color) as { pgn: string }[];

  const tally = new Map<string, Tally>();
  let gamesUsed = 0;
  for (const g of games) {
    let history: any[];
    try {
      const c = new Chess();
      c.loadPgn(g.pgn);
      history = c.history({ verbose: true });
    } catch {
      continue;
    }
    if (history.length === 0) continue;
    gamesUsed++;
    for (let i = 0; i < history.length && i < maxPly; i++) {
      const m = history[i];
      const key = posKey(m.before);
      const uci = m.from + m.to + (m.promotion || '');
      let t = tally.get(key);
      if (!t) { t = { fen: m.before, moves: new Map() }; tally.set(key, t); }
      const rec = t.moves.get(uci) ?? { san: m.san, count: 0 };
      rec.count++;
      t.moves.set(uci, rec);
    }
  }

  const edges: SeedEdge[] = [];
  const emitted = new Set<string>();
  let hisNodes = 0;
  let oppNodes = 0;

  const build = (fen: string, parentFen: string, ply: number, visited: Set<string>) => {
    if (ply >= maxPly) return;
    const key = posKey(fen);
    if (visited.has(key)) return;
    const t = tally.get(key);
    if (!t) return;
    const iAmToMove = fen.split(' ')[1] === mineChar;
    const branches: { uci: string; san: string }[] = [];
    if (iAmToMove) {

      let best: { uci: string; san: string; count: number } | null = null;
      for (const [uci, rec] of t.moves) {
        if (rec.count < hisSupport) continue;
        if (!best || rec.count > best.count) best = { uci, san: rec.san, count: rec.count };
      }
      if (best) { branches.push({ uci: best.uci, san: best.san }); hisNodes++; }
    } else {

      for (const [uci, rec] of t.moves) {
        if (rec.count < oppSupport) continue;
        branches.push({ uci, san: rec.san });
      }
      if (branches.length) oppNodes++;
    }
    const nextVisited = new Set(visited).add(key);
    for (const b of branches) {
      const tag = `${key}|${b.uci}`;
      if (!emitted.has(tag)) {
        emitted.add(tag);
        edges.push({ color, fen: t.fen, move: b.uci, san: b.san, parentFen });
      }
      const applied = applyUci(t.fen, b.uci);
      if (applied) build(applied.fen, t.fen, ply + 1, nextVisited);
    }
  };

  build(START_FEN, '', 0, new Set());
  return { edges, hisNodes, oppNodes, gamesUsed };
}

export function replaceSeed(color: Color, edges: SeedEdge[]): number {
  const now = Date.now();
  const del = db.prepare("DELETE FROM repertoire_moves WHERE color = ? AND source = 'seed'");
  const ins = db.prepare(
    `INSERT INTO repertoire_moves (color, fen, move, san, parent_fen, source, created)
     VALUES (?, ?, ?, ?, ?, 'seed', ?)`,
  );
  const mine = colorChar(color);

  const importRows = db.prepare("SELECT fen FROM repertoire_moves WHERE color = ? AND source = 'import'")
    .all(color) as { fen: string }[];
  const importHisKeys = new Set(
    importRows.filter((r) => r.fen.split(' ')[1] === mine).map((r) => posKey(r.fen)),
  );
  let inserted = 0;
  const tx = db.transaction((rows: SeedEdge[]) => {
    del.run(color);
    for (const e of rows) {
      if (e.fen.split(' ')[1] === mine && importHisKeys.has(posKey(e.fen))) continue;
      ins.run(e.color, e.fen, e.move, e.san, e.parentFen, now);
      inserted++;
    }
  });
  tx(edges);
  return inserted;
}

export function importLine(color: Color, pgn: string): { added: number; sans: string[]; plies: number } {
  const c = new Chess();

  try {
    c.loadPgn(pgn);
  } catch {
    throw new Error('could not parse PGN');
  }
  const history = c.history({ verbose: true });
  if (history.length === 0) throw new Error('no moves in PGN');
  const mineChar = colorChar(color);
  const now = Date.now();

  const existing = db.prepare('SELECT id, fen, move FROM repertoire_moves WHERE color = ?')
    .all(color) as { id: number; fen: string; move: string }[];
  const byKey = new Map<string, { id: number; move: string }[]>();
  for (const r of existing) {
    const arr = byKey.get(posKey(r.fen)) ?? [];
    arr.push({ id: r.id, move: r.move });
    byKey.set(posKey(r.fen), arr);
  }

  const insert = db.prepare(
    `INSERT INTO repertoire_moves (color, fen, move, san, parent_fen, source, created)
     VALUES (?, ?, ?, ?, ?, 'import', ?)`,
  );
  const delById = db.prepare('DELETE FROM repertoire_moves WHERE id = ?');

  const sans: string[] = [];
  let added = 0;
  let parentFen = '';
  const tx = db.transaction(() => {
    for (const m of history) {
      const key = posKey(m.before);
      const isMine = m.before.split(' ')[1] === mineChar;
      const uci = m.from + m.to + (m.promotion || '');
      const here = byKey.get(key) ?? [];
      if (isMine) {

        for (const e of here) delById.run(e.id);
        insert.run(color, m.before, uci, m.san, parentFen, now);
        byKey.set(key, [{ id: -1, move: uci }]);
        added++;
      } else if (!here.some((e) => e.move === uci)) {

        insert.run(color, m.before, uci, m.san, parentFen, now);
        here.push({ id: -1, move: uci });
        byKey.set(key, here);
        added++;
      }
      sans.push(m.san);
      parentFen = m.before;
    }
  });
  tx();
  return { added, sans, plies: history.length };
}

export interface Deviation {
  gameId: string; url: string; ply: number; fen: string;
  played: string; book: string; line: string[]; openingName: string | null;
}

export function findDeviation(
  rep: Repertoire, game: { id: string; url: string; pgn: string; opening_name: string | null },
  maxPly = 20,
): Deviation | null {
  let history: any[];
  try {
    const c = new Chess();
    c.loadPgn(game.pgn);
    history = c.history({ verbose: true });
  } catch {
    return null;
  }
  const mineChar = colorChar(rep.color);
  const line: string[] = [];
  for (let i = 0; i < history.length && i < maxPly; i++) {
    const m = history[i];
    const iAmToMove = m.before.split(' ')[1] === mineChar;
    const edges = rep.nodes.get(posKey(m.before));
    const uci = m.from + m.to + (m.promotion || '');
    if (iAmToMove && edges && edges.length) {
      const book = edges[0];
      if (book.uci !== uci) {
        return {
          gameId: game.id, url: game.url, ply: i + 1, fen: m.before,
          played: m.san, book: book.san, line: line.slice(), openingName: game.opening_name,
        };
      }
    }

    if (!edges) break;
    line.push(m.san);
  }
  return null;
}
