import { usePref } from '../../lib/settings';

const DARK = Array.from({ length: 32 }, (_, i) => { const y = Math.floor(i / 4); return `M${(i % 4) * 2 + ((y + 1) % 2)} ${y}h1v1h-1z`; }).join('');
export function pawnSquares(fen: string): Array<{ x: number; y: number; white: boolean }> {
  return fen.split(' ')[0].split('/').flatMap((rank, y) => {
    let x = 0;
    return [...rank].flatMap((c) => { if (/\d/.test(c)) { x += Number(c); return []; } const at = x++; return c === 'P' || c === 'p' ? [{ x: at, y, white: c === 'P' }] : []; });
  });
}
export default function PawnPicture({ fen, side }: { fen: string; side: 'white' | 'black' }) {
  const set = usePref('board.pieces'), at = (n: number) => (side === 'white' ? n : 7 - n);
  return (
    <svg className="pawn-picture" viewBox="0 0 8 8" aria-hidden="true">
      <rect width="8" height="8" className="light" /><path d={DARK} className="dark" />
      {pawnSquares(fen).map((p) => <image key={`${p.x}${p.y}`} href={`/pieces/${set}/${p.white ? 'w' : 'b'}P.svg`} x={at(p.x)} y={at(p.y)} width="1" height="1" />)}
    </svg>
  );
}
