import { Chess } from 'chess.js';
import type { Fact, ToolLine } from '../../../shared/claims';
import {
  engineFact, esOf, ratingIn, evalFact, evalText, FORCED_MARGIN_CP, lineOutput, rankCp, sansOf, scoreOf, sideName, toolLine, turnOf,
} from './evaluate';
import { LOCAL_MAX_MEN, menOf, moverWdl, probeTb } from './tablebase';
import { FACT_DEPTH } from '../../engine/budget';
import { negateScore } from './refute';
import type { ToolDef } from './index';

export const compareTool: ToolDef = {
  name: 'compare',
  prefix: 'cmp',
  description: 'Compares two to four candidate moves in one position at the same depth (18, each move searched exactly). Returns each move\'s line and evaluation in White\'s view, the mover\'s winning chances after each, and whether each is equivalent to the best of them (within 0.80 pawns). Tablebase at 5 men or fewer.',
  inputSchema: {
    type: 'object',
    properties: {
      moves: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4, description: 'moves in SAN' },
      ply: { type: 'integer', minimum: 1, description: 'game ply: the position before that move' },
      fen: { type: 'string', description: 'a FEN, instead of a game ply' },
      call: { type: 'string', description: 'the id of an earlier tool call: its position' },
    },
    required: ['moves'],
    additionalProperties: false,
  },
  async run(input, env, id) {
    const fen = env.resolveFen(input);
    const raw = Array.isArray((input as { moves?: unknown }).moves) ? ((input as { moves: unknown[] }).moves).map(String) : [];
    if (raw.length < 2 || raw.length > 4) return env.fail(id, 'compare', fen, 'give two to four moves');
    const c = new Chess(fen);
    const legal = c.moves({ verbose: true });
    const picked: Array<{ san: string; uci: string }> = [];
    for (const s of raw) {
      const t = s.replace(/[!?+#]+$/g, '').trim();
      const m = legal.find((x) => x.san.replace(/[+#]$/, '') === t || x.from + x.to + (x.promotion ?? '') === t);
      if (!m) return env.fail(id, 'compare', fen, `${s} is not a legal move in this position`);
      if (!picked.some((p) => p.uci === m.from + m.to + (m.promotion ?? ''))) picked.push({ san: m.san, uci: m.from + m.to + (m.promotion ?? '') });
    }
    if (picked.length < 2) return env.fail(id, 'compare', fen, 'the moves are the same move');
    const lines: ToolLine[] = [];
    let depth = FACT_DEPTH;
    let source: 'engine' | 'tablebase' = 'engine';
    if (menOf(fen) <= LOCAL_MAX_MEN && (fen.split(' ')[2] ?? '-') === '-') {
      const tb = await probeTb(fen, env);
      if (tb) {
        source = 'tablebase';
        depth = 99;
        for (const p of picked) {
          const m = tb.result.moves.find((x) => x.uci === p.uci);
          const wdl = m ? moverWdl(m.category) : null;
          if (wdl === null) return env.fail(id, 'compare', fen, `no tablebase result for ${p.san}`);
          lines.push(toolLine(`${id}.L${lines.length + 1}`, fen, [p.san], { k: 'tb', wdl }, 99, 1));
        }
      }
    }
    if (!lines.length) {
      const f = await engineFact(fen, FACT_DEPTH, picked.length, env, picked.map((p) => p.uci));
      depth = f.reached || FACT_DEPTH;
      for (const p of picked) {
        const ev = f.evals.find((e) => e.bestMove === p.uci);
        if (!ev) return env.fail(id, 'compare', fen, `the engine returned no line for ${p.san}`);
        const sans = sansOf(fen, ev.pv);
        lines.push(toolLine(`${id}.L${lines.length + 1}`, fen, sans.length ? sans : [p.san], scoreOf(ev), ev.depth || depth, 1));
      }
    }
    const bestRank = Math.max(...lines.map((l) => rankCp(l.score)));
    const facts: Fact[] = [];
    const fields: Record<string, number> = { depth };
    const out = lines.map((l, i) => {
      const es = Math.round(esOf(l.score, ratingIn(env, turnOf(fen))) * 100);
      fields[`m${i + 1}WinChance`] = es;
      const after = new Chess(fen);
      after.move(l.sans[0]);
      facts.push(evalFact(`${id}.m${i + 1}`, after.fen(), negateScore(l.score), depth, l.id));
      const equivalent = source === 'tablebase' ? rankCp(l.score) === bestRank : bestRank - rankCp(l.score) <= FORCED_MARGIN_CP;
      return { move: l.sans[0], ...lineOutput(l), moverWinChancePct: es, equivalentToBest: equivalent };
    });
    if (lines.length >= 2) fields.gap = Math.abs(fields.m1WinChance - fields.m2WinChance);
    const best = lines.reduce((a, b) => (rankCp(b.score) > rankCp(a.score) ? b : a));
    return {
      id, tool: 'compare', ok: true, fen,
      output: { id, fen, mover: sideName(turnOf(fen)), source, depth: source === 'tablebase' ? 'tablebase' : depth, moves: out, bestOfThem: best.sans[0], bestEval: evalText(best.score, fen, source === 'tablebase' ? null : depth) },
      facts, lines, fields,
      evalOf: { fen, score: best.score, depth },
      ms: 0,
    };
  },
};
