import type { Fact } from '../../../shared/claims';
import { numberLine } from '../context';
import type { ToolDef } from './index';

export const WINDOW_MAX = 24;

export const gameContextTool: ToolDef = {
  name: 'game_context',
  prefix: 'gc',
  description: 'The game record: players, his colour, result, opening, key moments with their focus ids, and for a window of plies (at most 24) each move with its FEN, clock and think time. The winning chances listed here come from the quick stored analysis: use them to find moments, then call evaluate or refute for numbers you can cite.',
  inputSchema: {
    type: 'object',
    properties: {
      fromPly: { type: 'integer', minimum: 1 },
      toPly: { type: 'integer', minimum: 1 },
    },
    additionalProperties: false,
  },
  async run(input, env, id) {
    const ctx = env.ctx;
    if (!ctx) return env.fail(id, 'game_context', null, 'this question is not about a game');
    const inp = input as { fromPly?: number; toPly?: number };
    const n = ctx.plies.length;
    let from = Number.isInteger(inp.fromPly) ? Number(inp.fromPly) : Math.max(1, (ctx.focus[0]?.ply ?? 1) - 6);
    let to = Number.isInteger(inp.toPly) ? Number(inp.toPly) : from + 11;
    from = Math.max(1, Math.min(n, from));
    to = Math.max(from, Math.min(n, to, from + WINDOW_MAX - 1));
    const facts: Fact[] = [];
    if (ctx.openingName) facts.push({ id: `${id}.opening`, type: 'opening', name: ctx.openingName, eco: ctx.eco ?? undefined, source: 'header' });
    return {
      id, tool: 'game_context', ok: true, fen: null,
      output: {
        id, white: ctx.white, black: ctx.black, you: ctx.userColor === 'w' ? 'White' : 'Black',
        result: ctx.result, ending: ctx.resultDetail, timeControl: ctx.timeControl, eco: ctx.eco, opening: ctx.openingName,
        keyMoments: ctx.keyMoments.moments.map((m) => ({
          ply: m.ply, kind: m.kind, move: numberLine(m.fenBefore, [m.san]), verified: m.verified,
          focusId: ctx.focus.find((f) => f.ply === m.ply)?.id ?? null,
        })),
        plies: ctx.plies.slice(from - 1, to).map((p) => ({
          ply: p.ply, move: numberLine(p.fenBefore, [p.san]), fenBefore: p.fenBefore, you: p.isUser,
          clock: p.clock !== null ? Math.round(p.clock) : null, thinkSeconds: p.think,
          quickWinChanceForYou: p.esBefore !== null ? Math.round(p.esBefore * 100) : null,
        })),
      },
      facts, lines: [], fields: { plies: n }, evalOf: null, ms: 0,
    };
  },
};
