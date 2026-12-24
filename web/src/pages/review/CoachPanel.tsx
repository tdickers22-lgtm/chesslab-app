import { useMemo } from 'react';
import CoachChat, { type PendingAsk } from '../../components/CoachChat';
import type { NamedMove } from '../../../../shared/chess/namedMove';
import type { KeyMoment } from '../../lib/reviewApi';
import type { ChipContext } from '../../lib/lineChips';
import type { LineHandlers } from '../../ui/LineChip';
import './review.css';

const numbered = (m: KeyMoment, san: string) => `${m.moveNo}${m.fenBefore.split(' ')[1] === 'b' ? '...' : '.'}${san}`;

export function suggestionsFor(moments: KeyMoment[]): string[] {
  const top = [...moments].sort((a, b) => b.drop - a.drop).slice(0, 3);
  const out = top.map((m, i) => {
    if (m.kind === 'missed') return `What did I miss before ${numbered(m, m.san)}?`;
    return i === 1 && m.bestSan ? `What should I have played instead of ${numbered(m, m.san)}?` : `Why was ${numbered(m, m.san)} bad?`;
  });
  if (out.length < 3) out.push('What was the turning point of this game?');
  if (out.length < 3) out.push('What should I study after this game?');
  return out.slice(0, 3);
}

export default function CoachPanel({ gameId, focusPly, about = null, line = null, moments, chip, nameMove, pending, onPendingSent, active, onPlay, onPreview }: {
  gameId: string;

  focusPly: number | null;

  about?: string | null;

  line?: { from: number; uci: string[]; label: string } | null;
  moments: KeyMoment[];
  chip: ChipContext;

  nameMove: (question: string) => NamedMove | null;
  pending: PendingAsk | null;
  onPendingSent: (nonce: number) => void;
  active: boolean;
} & LineHandlers) {
  const lineKey = line ? `${line.from}:${line.uci.join(' ')}` : '';
  const target = useMemo(
    () => (line ? { mode: 'game' as const, gameId, ply: line.from, line: line.uci } : { mode: 'game' as const, gameId, ply: focusPly }),
    [gameId, focusPly, lineKey],
  );
  const suggestions = useMemo(() => suggestionsFor(moments), [moments]);
  return (
    <CoachChat
      className="coach-panel"
      target={target}
      chip={chip}
      suggestions={suggestions}
      nameMove={nameMove}
      pending={pending}
      onPendingSent={onPendingSent}
      active={active}
      onPlayLine={onPlay}
      onPreviewLine={onPreview}

      context={line ? `Asking about your line ${line.label}` : about ? `Asking about ${about}` : 'Asking about the whole game'}
      intro="Ask about any move of this game. The Coach uses Stockfish, the tablebase, master games and your own history, and every sentence is checked before you see it. Questions are about the move on the board unless you name another. In a line of your own, they are about that line."
    />
  );
}
