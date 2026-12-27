import { Chess, type Move } from 'chess.js';
import { db } from '../db/index';
import { sharedPool } from '../engine/pool';
import { slot } from '../engine/slot';
import { scoreCp, type SearchOpts } from '../engine/uci';
import type { EngineEval } from '../../shared/types';
import { labelGame, movesOf, ratingsOf, readEvals, readProbes, storeLabels } from './labels';
import { storedAccuracy } from './report';
import { motifsOf } from './mistakes';
import { phaseOf } from './phase';

export const DEEP_NODES = 1_500_000;

export type Look = (fen: string, opts: SearchOpts) => Promise<EngineEval[]>;
const look: Look = (fen, opts) => slot.interactive(() => sharedPool().with((e) => e.evaluate(fen, opts)));

interface Row { ply: number; cp: number; eval2: number | null; best_move: string; nodes: number | null }
interface GameLine { id: string; pgn: string; color: 'white' | 'black'; analyzed: number; user_rating: number | null; opp_rating: number | null }

const running = new Map<string, Promise<boolean>>();

export function recheckMove(gameId: string, ply: number, search: Look = look): Promise<boolean> {

  const job = (running.get(gameId) ?? Promise.resolve(false)).catch(() => false).then(() => recheck(gameId, ply, search));
  running.set(gameId, job);
  return job.finally(() => { if (running.get(gameId) === job) running.delete(gameId); });
}

async function recheck(gameId: string, ply: number, search: Look): Promise<boolean> {
  const game = db.prepare('SELECT id, pgn, color, analyzed, user_rating, opp_rating FROM games WHERE id = ?').get(gameId) as GameLine | undefined;
  if (!game?.analyzed) return false;
  const c = new Chess();
  let hist: Move[];
  try { c.loadPgn(game.pgn); hist = c.history({ verbose: true }); } catch { return false; }
  const m = hist[ply - 1];
  const read = db.prepare('SELECT ply, cp, eval2, best_move, nodes FROM evals WHERE game_id = ? AND ply = ?');
  const rowAt = (p: number) => read.get(gameId, p) as Row | undefined;
  if (!m || !rowAt(ply) || !rowAt(ply + 1)) return false;

  const found = new Map<number, EngineEval>();
  for (const [p, fen] of [[ply + 1, m.after], [ply, m.before]] as const) {
    if (new Chess(fen).isGameOver() || (rowAt(p)!.nodes ?? 0) >= DEEP_NODES) continue;
    const top = (await search(fen, { nodes: DEEP_NODES, multipv: 1, fresh: p === ply + 1 }))[0];
    if (top) found.set(p, top);
  }
  if (!found.size) return false;

  const before = [ply, ply + 1].map((p) => rowAt(p));
  if (!before[0] || !before[1]) return false;

  const moves = movesOf(hist), ratings = ratingsOf(game), sideAt = (p: number) => moves.fens[p - 1].split(' ')[1] as 'w' | 'b';
  db.transaction(() => {
    const put = db.prepare('UPDATE evals SET cp = ?, eval2 = ?, best_move = ?, nodes = ? WHERE game_id = ? AND ply = ?');
    for (const [p, top] of found) {
      const old = rowAt(p)!, cp = scoreCp(top, sideAt(p));

      put.run(cp, old.eval2 === null ? null : cp + (old.eval2 - old.cp), top.bestMove, DEEP_NODES, gameId, p);
    }
    const rows = readEvals(gameId);
    const { labels, moves: made } = labelGame(moves, rows, ratings, readProbes(gameId));
    storeLabels(gameId, labels);

    const mine = game.color === 'white' ? 'w' : 'b', sign = mine === 'w' ? 1 : -1, by = new Map(rows.map((r) => [r.ply, r]));
    const stored = db.prepare('SELECT id, motifs, best_line, refute_line FROM mistakes WHERE game_id = ? AND ply = ? AND move_played IS NOT NULL');
    for (const p of [ply - 1, ply, ply + 1]) {
      const l = made.find((x) => x.ply === p), h = hist[p - 1], a = by.get(p), b = by.get(p + 1);
      if (!l || !h || !a || !b || h.color !== mine) continue;
      const had = stored.get(gameId, p) as { id: number; motifs: string; best_line: string; refute_line: string | null } | undefined;
      const severity = l.cls === 'book' ? null : l.severity;
      if (!severity) { if (had) db.prepare("UPDATE mistakes SET severity = 'none' WHERE id = ?").run(had.id); continue; }
      const best = found.get(p), reply = found.get(p + 1);
      const lines = {
        motifs: best && reply ? JSON.stringify(motifsOf(h.before, best, { fen: h.after, ...reply })) : had?.motifs ?? JSON.stringify(motifsOf(h.before, best ?? null, reply ? { fen: h.after, ...reply } : null)),
        best: best ? JSON.stringify(best.pv.slice(0, 10)) : had?.best_line ?? JSON.stringify([a.bestMove]),
        reply: reply ? JSON.stringify(reply.pv.slice(0, 16)) : had?.refute_line ?? '[]',
      };
      const from = Math.round(sign * a.cp), to = Math.round(sign * b.cp), lost = Math.max(0, from - to);
      if (had) {
        db.prepare('UPDATE mistakes SET best_move = ?, eval_before = ?, eval_after = ?, cp_loss = ?, severity = ?, motifs = ?, best_line = ?, refute_line = ? WHERE id = ?')
          .run(a.bestMove, from, to, lost, severity, lines.motifs, lines.best, lines.reply, had.id);
      } else {
        db.prepare(`INSERT INTO mistakes (game_id, ply, fen, move_played, best_move, eval_before, eval_after, cp_loss, severity, phase, motifs, best_line, refute_line)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(gameId, p, h.before, moves.ucis[p - 1], a.bestMove, from, to, lost, severity, phaseOf(h.before, p), lines.motifs, lines.best, lines.reply);
      }
    }
    const first = moves.fens[0].split(' ')[1] === 'b' ? 'black' : 'white';
    const n = Math.min(hist.length, rows.length - 1);
    db.prepare('UPDATE games SET accuracy = ? WHERE id = ?').run(storedAccuracy(rows, moves.ucis.slice(0, n), game.color, ratings[game.color], first), gameId);
  })();
  return true;
}
