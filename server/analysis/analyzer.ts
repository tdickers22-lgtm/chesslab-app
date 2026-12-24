import { Chess } from 'chess.js';
import type { Statement } from 'better-sqlite3';
import { db } from '../db/index';
import { analysisPool, type WithPool } from '../engine/pool';
import { slot } from '../engine/slot';
import { phaseOf, endgameTheme } from './phase';
import { classifyLine } from './motifs';
import { labelGame, ratingsOf, storeLabels, storeProbes } from './labels';
import { storedAccuracy } from './report';
import { PLAN, PLAN_ID, type Plan } from './plan';
import { searchGame, type SearchHowTo } from './search';
import type { GameRow, EngineEval } from '../../shared/types';

export const ANALYZE_DEPTH = Math.max(1, Number(process.env.ANALYZE_DEPTH) || 20);

export const MAX_PLIES = Math.max(160, Number(process.env.MAX_PLIES) || 300);

export interface PlyRecord {
  ply: number;
  fen: string;
  moveUci: string;
  isUser: boolean;
}

export function extractPlies(pgn: string, userColor: 'white' | 'black'): PlyRecord[] {
  return parseGame(pgn, userColor).plies;
}

function parseGame(pgn: string, userColor: 'white' | 'black') {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const moves = chess.history({ verbose: true });
  const out: PlyRecord[] = [];
  for (let i = 0; i < Math.min(moves.length, MAX_PLIES); i++) {
    const m = moves[i];
    out.push({
      ply: i + 1,
      fen: m.before,
      moveUci: m.from + m.to + (m.promotion ?? ''),
      isUser: (m.color === 'w') === (userColor === 'white'),
    });
  }

  for (let i = moves.length; i > MAX_PLIES; i--) chess.undo();
  return { plies: out, finalChess: chess };
}

export function analysisTotal(pgn: string): number {
  try {
    const c = new Chess();
    c.loadPgn(pgn);
    const n = Math.min(c.history().length, MAX_PLIES);
    return n < 8 ? 0 : n + 1;
  } catch {
    return 0;
  }
}

export interface AnalyzeOptions extends Partial<Omit<SearchHowTo, 'pool' | 'plan'>> {

  pool?: WithPool;

  plan?: Plan;
}

const markAnalyzed = db.prepare('UPDATE games SET analyzed = 1, accuracy = ?, analyze_depth = ? WHERE id = ?');

let v14: { insertEval: Statement; stamp: Statement } | null = null;
const v14Statements = () => (v14 ??= {
  insertEval: db.prepare('INSERT OR REPLACE INTO evals (game_id, ply, cp, eval2, eval2_rough, best_move, nodes) VALUES (?, ?, ?, ?, ?, ?, ?)'),
  stamp: db.prepare('UPDATE games SET analyze_plan = ?, analyze_nodes = ? WHERE id = ?'),
});

export async function analyzeGame(game: Pick<GameRow, 'id' | 'pgn' | 'color'>, options: AnalyzeOptions = {}): Promise<number> {
  const plan = options.plan ?? PLAN;
  const insertMistake = db.prepare(`INSERT INTO mistakes
  (id, game_id, ply, fen, move_played, best_move, eval_before, eval_after, cp_loss, severity, phase, motifs, best_line, refute_line)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const dropMistake = db.prepare('DELETE FROM mistakes WHERE id = ?');
  const noMistake = db.prepare("UPDATE mistakes SET severity = 'none' WHERE id = ?");
  const { insertEval, stamp } = v14Statements();
  const nothingToDo = () => { markAnalyzed.run(null, ANALYZE_DEPTH, game.id); stamp.run(PLAN_ID, null, game.id); return 0; };
  let plies: PlyRecord[], finalChess: Chess;
  try { ({ plies, finalChess } = parseGame(game.pgn, game.color)); } catch { return nothingToDo(); }
  if (plies.length < 8) return nothingToDo();

  let terminalCp: number | null = null;
  if (finalChess.isCheckmate()) terminalCp = finalChess.turn() === 'w' ? -10000 : 10000;
  else if (finalChess.isDraw()) terminalCp = 0;
  const known = db.prepare('SELECT user_rating, opp_rating FROM games WHERE id = ?').get(game.id) as { user_rating: number | null; opp_rating: number | null } | undefined;
  const ratings = ratingsOf({ color: game.color, ...known });
  const found = await searchGame(
    { moves: plies.map((p) => ({ fen: p.fen, uci: p.moveUci })), finalFen: finalChess.fen(), terminalCp, ratings },
    { ...options, plan, pool: options.pool ?? analysisPool(), priority: options.priority ?? slot.priority() },
  );
  const rows = found.rows();

  const evals = plies.map((_, i) => {
    const top = found.deepest(i).evs[0];
    return { cpWhite: rows[i].cp, best: top.bestMove, pv: top.pv, mate: top.mate };
  });

  const finalEval: EngineEval | null = found.deepest(plies.length).evs[0] ?? null;
  const finalCpWhite = rows[plies.length].cp;
  const total = plies.length + 1;
  const sign = game.color === 'white' ? 1 : -1;

  const played = plies.map((p) => p.moveUci), probes = found.probes();
  const { labels, moves } = labelGame({ fens: [...plies.map((p) => p.fen), finalChess.fen()], ucis: played }, rows, ratings, probes);
  const severityAt = new Map(moves.map((m) => [m.ply, m.cls === 'book' ? null : m.severity]));
  const accuracy = storedAccuracy(rows, played, game.color, ratings[game.color], plies[0].fen.split(' ')[1] === 'b' ? 'black' : 'white');
  let mistakes = 0;

  const tx = db.transaction(() => {

    const before = new Map((db.prepare('SELECT ply, id FROM mistakes WHERE game_id = ? AND move_played IS NOT NULL').all(game.id) as Array<{ ply: number; id: number }>).map((r) => [r.ply, r.id]));
    const kept = new Set<number>();
    db.prepare('DELETE FROM evals WHERE game_id = ? AND ply > ?').run(game.id, total);
    for (let i = 0; i < plies.length; i++) {
      insertEval.run(game.id, plies[i].ply, rows[i].cp, rows[i].eval2, rows[i].eval2Rough, evals[i].best, rows[i].nodes);
      if (!plies[i].isUser) continue;

      const severity = severityAt.get(plies[i].ply);
      if (!severity) continue;
      const cpBefore = sign * evals[i].cpWhite;
      const cpAfter = sign * (i + 1 < plies.length ? evals[i + 1].cpWhite : finalCpWhite);
      const cpLoss = Math.max(0, cpBefore - cpAfter);
      mistakes++;

      const p = plies[i];
      const phase = phaseOf(p.fen, p.ply);
      const motifSet = new Set<string>();

      for (const m of classifyLine(p.fen, evals[i].pv, 8, { mate: evals[i].mate })) motifSet.add(m);

      if (i + 1 < plies.length) for (const m of classifyLine(plies[i + 1].fen, evals[i + 1].pv, 8, { mate: evals[i + 1].mate })) motifSet.add(`allowed:${m}`);
      else if (finalEval) for (const m of classifyLine(finalChess.fen(), finalEval.pv, 8, { mate: finalEval.mate })) motifSet.add(`allowed:${m}`);
      const eg = endgameTheme(p.fen);
      if (eg) motifSet.add(eg);

      const id = before.get(p.ply) ?? null;
      if (id !== null) { kept.add(p.ply); dropMistake.run(id); }
      insertMistake.run(
        id, game.id, p.ply, p.fen, p.moveUci, evals[i].best,
        Math.round(cpBefore), Math.round(cpAfter), Math.round(cpLoss),
        severity, phase, JSON.stringify([...motifSet]), JSON.stringify(evals[i].pv.slice(0, 10)), JSON.stringify((i + 1 < plies.length ? evals[i + 1].pv : finalEval?.pv ?? []).slice(0, 16)),
      );
    }
    for (const [ply, id] of before) if (!kept.has(ply)) noMistake.run(id);

    insertEval.run(game.id, total, finalCpWhite, null, null, finalEval?.bestMove ?? '', rows[plies.length].nodes);
    storeProbes(game.id, probes);
    storeLabels(game.id, labels);
    markAnalyzed.run(accuracy, ANALYZE_DEPTH, game.id);
    stamp.run(PLAN_ID, plan.rounds.reduce((a, b) => a + b, 0), game.id);
  });
  tx();
  return mistakes;
}
