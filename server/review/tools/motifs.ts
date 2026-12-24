import { classifyLine } from '../../analysis/motifs';
import type { Fact } from '../../../shared/claims';
import { uciOfSan } from './evaluate';
import type { ToolDef } from './index';
import { Chess } from 'chess.js';

function uciLine(fen: string, sans: string[]): string[] {
  const out: string[] = [];
  let c: Chess;
  try { c = new Chess(fen); } catch { return out; }
  for (const s of sans) {
    const u = uciOfSan(c.fen(), s);
    if (!u) break;
    c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    out.push(u);
  }
  return out;
}

export const motifsTool: ToolDef = {
  name: 'motifs',
  prefix: 'mot',
  description: 'Tactical motif tags (fork, pin, skewer, hanging piece, discovered attack, mate patterns and more). Give "line": the id of a line from an earlier tool call, to classify that line from its start. Or give "ply": one of his moves, for the tags the game analysis stored (what he missed and what he allowed).',
  inputSchema: {
    type: 'object',
    properties: {
      line: { type: 'string', description: 'id of a line from an earlier call, e.g. rf1.L1' },
      ply: { type: 'integer', minimum: 1, description: 'one of his moves in the game' },
    },
    additionalProperties: false,
  },
  async run(input, env, id) {
    const inp = input as { line?: string; ply?: number };
    if (typeof inp.line === 'string' && inp.line) {
      const l = env.lineById(inp.line);
      if (!l) return env.fail(id, 'motifs', null, `no line with id ${inp.line} in this turn`);
      const uci = uciLine(l.fromFen, l.sans);
      const mate = l.score.k === 'mate' ? (l.score.sign > 0 ? l.score.n : -l.score.n) : null;
      const tags = classifyLine(l.fromFen, uci, 8, { mate });
      const fact: Fact = { id, type: 'motifs', lineId: l.id, fen: l.fromFen, tags };
      return {
        id, tool: 'motifs', ok: true, fen: l.fromFen,
        output: { id, line: l.id, beneficiary: l.startColor === 'w' ? 'White' : 'Black', tags, note: tags.length ? 'tags for the side that starts the line' : 'no motif detected in this line' },
        facts: [fact], lines: [], fields: { tags: tags.length }, evalOf: null, ms: 0,
      };
    }
    if (Number.isInteger(inp.ply)) {
      const ply = inp.ply as number;
      const stored = env.storedTags?.(ply) ?? null;
      if (stored === null) return env.fail(id, 'motifs', null, `no stored analysis for ply ${ply} (only his mistakes carry tags)`);
      const missed = stored.filter((t) => !t.startsWith('allowed:'));
      const allowed = stored.filter((t) => t.startsWith('allowed:')).map((t) => t.slice('allowed:'.length));
      const tags = [...new Set([...missed, ...allowed])];
      const fact: Fact = { id, type: 'motifs', ply, tags };
      return {
        id, tool: 'motifs', ok: true, fen: env.ctx?.plies[ply - 1]?.fenBefore ?? null,
        output: { id, ply, move: env.ctx?.plies[ply - 1]?.san ?? null, missed, allowed },
        facts: [fact], lines: [], fields: { tags: tags.length }, evalOf: null, ms: 0,
      };
    }
    return env.fail(id, 'motifs', null, 'give a line id or a ply');
  },
};
