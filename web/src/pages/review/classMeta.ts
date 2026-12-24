import type { MoveClass } from '../../lib/reviewApi';

export const CLASS_META: Record<MoveClass, { label: string }> = {
  brilliant: { label: 'Brilliant' },
  great: { label: 'Great' },
  tricky: { label: 'Tricky' },
  best: { label: 'Best' },
  excellent: { label: 'Excellent' },
  good: { label: 'Good' },
  book: { label: 'Book' },
  inaccuracy: { label: 'Inaccuracy' },
  mistake: { label: 'Mistake' },
  miss: { label: 'Miss' },
  blunder: { label: 'Blunder' },
};
export const CLASS_ORDER: MoveClass[] = ['brilliant', 'great', 'tricky', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
