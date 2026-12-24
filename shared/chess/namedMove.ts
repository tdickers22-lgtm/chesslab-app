import { Chess } from 'chess.js';

export interface GameMove { ply: number; moveNo: number; mover: 'w' | 'b'; isUser: boolean; san: string; fenBefore: string }
export interface NamedMove {
  ply: number;

  text: string;
}

const SAN = '(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?|O-O-O|O-O|0-0-0|0-0)';
const NUMBERED = new RegExp(`(?<![\\w.])(\\d{1,3})(?:\\s*(\\.{2,3}|\\u2026|\\.)\\s*|\\s+)(${SAN})(?![\\w-])`, 'g');
const BARE = new RegExp(`(?<![\\w.=/-])(${SAN})(?![\\w-])`, 'g');
const MOVE_NO = /\bmoves?\s+(\d{1,3})\b|\b(\d{1,3})(?:st|nd|rd|th)\s+move\b/i;
const PLAIN_SQUARE = /^[a-h][1-8]$/;

const PLAYED = /(?:\bplay(?:ed|ing)?|\bpush(?:ed|ing)?|\bmove)\s+$/i;

const tidy = (q: string) => q
  .replace(/(?<![\w])([kqrn])(?=[a-h]?[1-8]?x?[a-h][1-8](?!\w))/g, (c) => c.toUpperCase())
  .replace(/(?<![\w])b(?=[a-h][1-8](?!\w))/g, 'B')
  .replace(/(?<![\w-])o-o(-o)?(?![\w-])/g, (c) => c.toUpperCase());
const plain = (san: string) => san.replace(/[+#!?]/g, '').replace(/0/g, 'O');
const label = (m: GameMove) => `${m.moveNo}${m.mover === 'w' ? '.' : '...'}${m.san}`;

function legalIn(fen: string, san: string): boolean {
  try { return !!new Chess(fen).move(san); } catch { return false; }
}

export function namedMove(question: string, moves: readonly GameMove[], at: number | null, variation?: { sans: readonly string[]; fens: readonly string[] } | null): NamedMove | null {
  question = tidy(question);
  const near = at ?? moves.length;
  const inLine = (san: string) => !!variation?.sans.some((s) => plain(s) === san);
  const pick = (hits: GameMove[]): NamedMove | null => {
    if (!hits.length) return null;

    const best = [...hits].sort((a, b) => Number(b.isUser) - Number(a.isUser) || Math.abs(a.ply - near) - Math.abs(b.ply - near))[0];
    return { ply: best.ply, text: label(best) };
  };

  for (const [, no, dots, raw] of question.matchAll(NUMBERED)) {
    const san = plain(raw);
    if (inLine(san)) return null;
    const there = moves.filter((m) => m.moveNo === Number(no) && (!dots || dots === '.' || m.mover === 'b'));
    const played = there.filter((m) => plain(m.san) === san);
    if (played.length) return pick(played);

    if (!dots) continue;
    const could = there.filter((m) => (dots === '.' ? m.mover === 'w' : true) && legalIn(m.fenBefore, san));
    if (could.length) return pick(could);
  }

  const here = moves.find((m) => m.ply === at) ?? null;
  for (const hit of question.matchAll(BARE)) {
    const san = plain(hit[1]);
    if (PLAIN_SQUARE.test(san) && !PLAYED.test(question.slice(0, hit.index))) continue;
    if (inLine(san) || variation?.fens.some((f) => legalIn(f, san))) return null;
    if (!variation && here && plain(here.san) === san) return { ply: here.ply, text: label(here) };

    if (!variation && here && legalIn(here.fenBefore, san)) return null;
    const after = here ? moves.find((m) => m.ply === here.ply + 1) : moves[0];
    if (after && plain(after.san) !== san && legalIn(after.fenBefore, san)) return null;
    const found = pick(moves.filter((m) => plain(m.san) === san));
    if (found) return found;
  }

  const no = MOVE_NO.exec(question);
  return no ? pick(moves.filter((m) => m.moveNo === Number(no[1] ?? no[2]))) : null;
}
