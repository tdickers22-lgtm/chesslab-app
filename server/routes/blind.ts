import { Router } from 'express';
import { Chess } from 'chess.js';
import { getRating, getBlindTax, blindCaps } from '../model/index';
import { PIECE_BASE, DEPTH_BASE } from '../model/blindtax';

const router = Router();

const PIECE_NAMES: Record<string, string> = {
  k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn',
};

const PIECE_ORDER = ['k', 'q', 'r', 'b', 'n', 'p'] as const;

function colorName(c: 'w' | 'b'): string { return c === 'w' ? 'White' : 'Black'; }

function listSquares(sqs: string[]): string {
  if (sqs.length === 2) return `${sqs[0]} and ${sqs[1]}`;
  return sqs.join(', ');
}

export interface DescribeGroup { label: string; squares: string[] }

function describePosition(chess: Chess): { text: string; groups: DescribeGroup[] } {

  const bucket = new Map<string, string[]>();
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      const key = sq.color + sq.type;
      (bucket.get(key) ?? bucket.set(key, []).get(key)!).push(sq.square);
    }
  }
  for (const sqs of bucket.values()) sqs.sort();

  const turn = chess.turn() as 'w' | 'b';
  const groups: DescribeGroup[] = [];
  let text = `${colorName(turn)} to move${chess.inCheck() ? ', in check' : ''}.`;
  for (const color of ['w', 'b'] as const) {
    const parts: string[] = [];
    for (const type of PIECE_ORDER) {
      const sqs = bucket.get(color + type);
      if (!sqs?.length) continue;
      const name = PIECE_NAMES[type] + (sqs.length > 1 ? 's' : '');
      parts.push(`${name} on ${listSquares(sqs)}`);
      groups.push({ label: `${colorName(color)} ${name}`, squares: sqs });
    }
    if (parts.length) text += ` ${colorName(color)}: ${parts.join(', ')}.`;
  }
  return { text, groups };
}

function spokenMove(game: Chess, uci: string): { text: string; san: string } {
  const m = uci.trim().toLowerCase().match(/^([a-h][1-8])([a-h][1-8])([qrbn])?$/);
  if (!m) throw new Error(`bad uci: ${uci}`);
  const legal = game.moves({ verbose: true });
  const mv = legal.find((x) => x.from === m[1] && x.to === m[2] && (x.promotion ?? '') === (m[3] ?? ''));
  if (!mv) throw new Error(`illegal move ${uci} in ${game.fen()}`);
  const ambiguous = legal.some((x) =>
    x.piece === mv.piece && x.to === mv.to && x.from !== mv.from && !!x.captured === !!mv.captured);
  game.move(mv.san);

  let text: string;
  if (mv.san.startsWith('O-O-O')) text = 'Castles queenside';
  else if (mv.san.startsWith('O-O')) text = 'Castles kingside';
  else {
    const name = PIECE_NAMES[mv.piece];
    const origin = ambiguous ? ` on ${mv.from}` : '';
    text = mv.captured
      ? `${name}${origin} takes on ${mv.to}`
      : `${name}${origin} to ${mv.to}`;
    text = text[0].toUpperCase() + text.slice(1);
    if (mv.flags.includes('e')) text += ', en passant';
    if (mv.promotion) text += `, promotes to a ${PIECE_NAMES[mv.promotion]}`;
  }
  if (game.isCheckmate()) text += ', checkmate';
  else if (game.inCheck()) text += ', check';
  return { text, san: mv.san };
}

router.get('/describe', (req, res) => {
  const fen = String(req.query.fen || '');
  let chess: Chess;
  try { chess = new Chess(fen); } catch (e) {
    res.status(400).json({ error: `invalid fen: ${(e as Error).message}` });
    return;
  }
  res.json(describePosition(chess));
});

router.post('/speak-move', (req, res) => {
  const { fen, uci } = req.body ?? {};
  if (typeof fen !== 'string' || typeof uci !== 'string') {
    res.status(400).json({ error: 'need { fen, uci }' });
    return;
  }
  try {
    const game = new Chess(fen);
    res.json(spokenMove(game, uci));
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

router.post('/say', (req, res) => {
  const { fen, moves } = req.body ?? {};
  if (typeof fen !== 'string' || !Array.isArray(moves) || moves.length > 40) { res.status(400).json({ error: 'need { fen, moves }' }); return; }
  try { const game = new Chess(fen); res.json({ said: moves.map((u) => spokenMove(game, String(u))) }); } catch (e) { res.status(400).json({ error: (e as Error).message }); }
});

router.get('/progress', (_req, res) => {
  const rating = getRating('blind');
  const tax = getBlindTax();
  const caps = blindCaps(rating.rating);
  let nextPieceAt: number | null = null;
  let nextPlyAt: number | null = null;
  for (let elo = Math.floor(rating.rating) + 1; elo <= rating.rating + 2500; elo++) {
    const c = blindCaps(elo);
    if (nextPieceAt === null && c.maxPieces > caps.maxPieces) nextPieceAt = elo;
    if (nextPlyAt === null && c.maxPlies > caps.maxPlies) nextPlyAt = elo;
    if (nextPieceAt !== null && nextPlyAt !== null) break;
  }
  res.json({
    rating, caps, nextPieceAt, nextPlyAt,
    tax: { ...tax, pieceBase: PIECE_BASE, depthBase: DEPTH_BASE },
  });
});

router.get('/status', (_req, res) => res.json({ module: 'blind', ready: true }));

export default router;
