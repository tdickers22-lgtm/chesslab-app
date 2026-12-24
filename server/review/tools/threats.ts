import type { Fact } from '../../../shared/claims';
import { build, nullMoveFen, type Color } from '../../../shared/chess/attackgraph';
import { hanging } from '../../../shared/chess/see';
import { engineFact, lineOutput, sansOf, scoreOf, sideName, toolLine, turnOf } from './evaluate';
import { LOCAL_MAX_MEN, menOf, tbLine } from './tablebase';
import type { ToolDef } from './index';

export const THREAT_DEPTH = 14;
const WORD: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

export const threatsTool: ToolDef = {
  name: 'threats',
  prefix: 'thr',
  description: 'Threats in a position: the best move the side NOT to move would play if it were its turn (null move search, depth 14), every man that can be captured with profit (exact exchange evaluation), and mate in one threats for both sides.',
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
    const stm = turnOf(fen);
    const threatSide = stm === 'w' ? 'b' : 'w';
    let threat: ReturnType<typeof lineOutput> | null = null;
    const lines = [];
    if (!g.inCheck) {
      const nm = nullMoveFen(fen);
      if (menOf(nm) <= LOCAL_MAX_MEN && (nm.split(' ')[2] ?? '-') === '-') {
        const t = await tbLine(nm, id, env, 4);
        if (t) { lines.push(t.line); threat = lineOutput(t.line); }
      } else {
        const f = await engineFact(nm, THREAT_DEPTH, 1, env);
        const ev = f.evals[0];
        const sans = ev ? sansOf(nm, ev.pv, 6) : [];
        if (ev && sans.length) {
          const l = toolLine(`${id}.L1`, nm, sans, scoreOf(ev), ev.depth || THREAT_DEPTH, 1);
          lines.push(l);
          threat = lineOutput(l);
        }
      }
    }
    return {
      id, tool: 'threats', ok: true, fen,
      output: {
        id, fen, sideToMove: sideName(stm), inCheck: g.inCheck,
        threatBySideNotToMove: g.inCheck ? 'not available: the side to move is in check' : threat ? { side: sideName(threatSide), ...threat, note: 'what that side would play if it could move again' } : null,
        capturableWithProfit: hang.map((h) => ({ square: h.square, piece: WORD[h.piece], owner: sideName(h.color), gainForCapturer: h.see, capturer: h.by })),
        mateInOne: { White: mates.w, Black: mates.b },
      },
      facts: [fact], lines,
      fields: { hanging: hang.length, hangingWhite: hang.filter((h) => h.color === 'w').length, hangingBlack: hang.filter((h) => h.color === 'b').length },
      evalOf: null,
      ms: 0,
    };
  },
};

