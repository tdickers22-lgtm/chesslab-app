import { moveName } from '../lib/settings';
import { Fragment } from 'react';
import { segmentSentence, type BoundRun, type ChipContext } from '../lib/lineChips';
import '../pages/review/review.css';

export interface LineHandlers {

  onPlay?: (run: BoundRun) => void;

  onPreview?: (run: BoundRun | null) => void;
}

export function LineChip({ run, text, onPlay, onPreview }: { run: BoundRun; text: string } & LineHandlers) {
  const play = () => { onPreview?.(null); onPlay?.(run); };

  return (
    <span
      role="button"
      tabIndex={0}
      className="line-chip mono"
      data-plies={run.uci.length}
      title="Play this line on the board"
      onClick={play}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); play(); } }}
      onMouseEnter={() => onPreview?.(run)}
      onMouseLeave={() => onPreview?.(null)}
      onFocus={() => onPreview?.(run)}
      onBlur={() => onPreview?.(null)}
    >
      {moveName(text)}
    </span>
  );
}

export function ChipText({ text, ctx, onPlay, onPreview }: { text: string; ctx: ChipContext } & LineHandlers) {
  const segs = segmentSentence(text, ctx);
  return (
    <>
      {segs.map((s, i) => (s.kind === 'line'
        ? <LineChip key={i} run={s.run} text={s.text} onPlay={onPlay} onPreview={onPreview} />
        : <Fragment key={i}>{moveName(s.text)}</Fragment>))}
    </>
  );
}

export default LineChip;
