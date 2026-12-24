import { moveName } from '../../lib/settings';
import type { EngineCard as Card, MoveClass } from '../../lib/reviewApi';
import type { ChipContext } from '../../lib/lineChips';
import { Button } from '../../ui/Button';
import { ChipText, type LineHandlers } from '../../ui/LineChip';
import Spinner from '../../ui/Spinner';
import { withoutDepth } from '../../lib/reviewRules';
import { CLASS_META } from './classMeta';
import { MoveMark } from '../../ui/MoveMark';
import './review.css';

export interface QuickFacts {
  label: string;
  cls: MoveClass | null;
  mine: boolean;
  esBefore: number | null;
  esAfter: number | null;

  best: string | null;

  gift?: number | null;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export default function EngineCard({ card, quick, loading, error, chip, onPlay, onPreview, onCheck, title, brief = false }: {
  card: Card | null;
  quick?: QuickFacts | null;
  loading?: boolean;
  error?: string | null;
  chip: ChipContext;

  onCheck?: () => void;
  title?: string;

  brief?: boolean;
} & LineHandlers) {
  const ctx: ChipContext = card
    ? { ...chip, lines: [card.best.line, card.refutation].filter((l): l is NonNullable<typeof l> => !!l) }
    : chip;
  const cls = quick?.cls ?? null;
  return (
    <div className="ecard" data-testid="engine-card">
      <div className="ecard-head">
        <span className="ecard-title">{moveName(title ?? (quick?.label ?? (card ? `${card.moveNo}${card.mover === 'w' ? '.' : '...'}${card.played}` : 'Engine')))}</span>
        {cls && <span className={`ecard-cls mc-${cls}`}><MoveMark name={cls} />{CLASS_META[cls].label}</span>}
        {card ? <span className="ecard-src">{/^depth /.test(card.source) ? 'Stockfish' : 'Tablebase'}</span>
          : !loading && onCheck ? <Button variant="quiet" size="sm" className="ecard-src" onClick={onCheck}>Look deeper</Button> : null}
      </div>
      {card ? (
        <div className="ecard-body">
          {card.sentences.slice(brief ? card.lead ?? 0 : 0).map((s, i) => <p key={i}><ChipText text={withoutDepth(s)} ctx={ctx} onPlay={onPlay} onPreview={onPreview} /></p>)}
        </div>
      ) : quick ? (
        <div className="ecard-body">
          {quick.esBefore !== null && quick.esAfter !== null && (
            <p>{quick.mine ? 'Your' : 'Their'} expected score went from {pct(quick.esBefore)} to {pct(quick.esAfter)}.{quick.best && <> Better was <ChipText text={quick.best} ctx={chip} onPlay={onPlay} onPreview={onPreview} />.</>}</p>
          )}
          {cls === 'miss' && quick.gift != null && (
            <p>The move before gave {quick.mine ? 'you' : 'them'} {Math.round(quick.gift)} points of expected score. This one let them go.</p>
          )}
          {quick.best && (quick.esBefore === null || quick.esAfter === null) && <p>Better was <ChipText text={quick.best} ctx={chip} onPlay={onPlay} onPreview={onPreview} />.</p>}
        </div>
      ) : null}
      {loading && <Spinner label="Stockfish is checking this move" />}
      {error && <p className="ecard-err">{error}</p>}
    </div>
  );
}
