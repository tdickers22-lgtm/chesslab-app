import type { Fact } from '../../../shared/claims';
import { build, type Color } from '../../../shared/chess/attackgraph';
import { hanging } from '../../../shared/chess/see';
import { materialBalance } from '../../../shared/chess/material';
import { sideName, turnOf } from './evaluate';
import type { ToolDef } from './index';

const WORD: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

export const positionTool: ToolDef = {
  name: 'position',
  prefix: 'pos',
  description: 'Exact board facts for a position, no engine: material balance in White\'s view, men that can be captured with profit (exact exchange evaluation), pins (pinner, pinned man, what it is pinned to), checks available to the side to move, and mate in one threats for both sides.',
  inputSchema: {
    type: 'object',
    properties: {
      ply: { type: 'integer', minimum: 1, description: 'game ply: the position before that move' },
      fen: { type: 'string', description: 'a FEN, instead of a game ply' },
      call: { type: 'string', description: 'the id of an earlier tool call: its position' },
    },
    additionalProperties: false,
  },
  async run(input, env, id) {
    const fen = env.resolveFen(input);
    const g = build(fen);
    const hang = hanging(fen);
    const mates = g.mateIn1 as Record<Color, string[] | null>;
    const fact: Fact = { id, type: 'threats', fen, mates, hanging: hang.map((h) => ({ square: h.square, color: h.color })) };
    const material = materialBalance(fen);
    const pieces: Record<string, Record<string, number>> = { White: {}, Black: {} };
    for (const s of Object.values(g.squares)) {
      if (!s.piece || s.piece.type === 'k') continue;
      const side = sideName(s.piece.color);
      pieces[side][WORD[s.piece.type]] = (pieces[side][WORD[s.piece.type]] ?? 0) + 1;
    }
    return {
      id, tool: 'position', ok: true, fen,
      output: {
        id, fen, sideToMove: sideName(turnOf(fen)), inCheck: g.inCheck,
        materialWhiteView: material, pieces,
        capturableWithProfit: hang.map((h) => ({ square: h.square, piece: WORD[h.piece], owner: sideName(h.color), gainForCapturer: h.see, capturer: h.by, ownerToMove: h.ownerToMove })),
        pins: g.pins.map((p) => ({ pinner: p.pinner, pinned: p.pinned, to: p.target, kind: p.kind })),
        checksForSideToMove: g.checks.map((c) => c.san),
        mateInOne: { White: mates.w, Black: mates.b },
      },
      facts: [fact], lines: [],
      fields: { material, hanging: hang.length, pins: g.pins.length, checks: g.checks.length },
      evalOf: null,
      ms: 0,
    };
  },
};
