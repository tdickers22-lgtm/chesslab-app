import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { PieceGlyph } from './SquareBoard';
import type { DrillId, DrillProps, Role, SBPiece } from './common';
import { changeText, ratingText } from '../../../../shared/ratings';
import { useRatings } from '../../lib/ratings';
import { BarRating } from '../../ratings/SectionRating';
import { usePageBar } from '../../ui/Page';
import { Button } from '../../ui/Button';
import { useOver, type OverBoard } from '../../trainer/useOver';
import Analysis from '../Analysis';
import TrainerLayout from '../../ui/TrainerLayout';

interface ShellProps {
  id: DrillId;
  title: string;
  explainer: string;
  state: DrillProps['state'];
  maxLevel: number;
  moved?: DrillProps['moved'];
  bestLabel?: string;
  onBack: () => void;
  board: ReactNode;
  strip?: ReactNode;
  actions?: ReactNode;

  look?: (OverBoard & { onNext: () => void }) | null;
  children?: ReactNode;
}

export default function Shell({ id, title, explainer, state, maxLevel, moved, bestLabel, onBack, board, strip, actions, look, children }: ShellProps) {
  usePageBar(null, title);
  const section = `vision.${id}`, all = useRatings(), change = moved?.find((m) => m.section === section);
  const { over, open, close } = useOver();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (over || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') onBack();
      else if (e.key === 'a' && look) { e.preventDefault(); open(look); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack, look, over, open]);

  return (
    <>
    {over && look && <Analysis over={{ ...over, onBack: close, onNext: () => { close(); look.onNext(); }, nextLabel: 'Next', backLabel: 'Back to the drill' }} />}
    <div className="tr-keep" hidden={!!over}>
    <TrainerLayout board={board} strip={strip} className="vdrill"
      actions={<>{actions}{look && <Button variant="plain" onClick={() => open(look)}>Analysis</Button>}</>}>
      <BarRating id={section} />
      {children}
      <div className="tl-foot">
        <p>{explainer}</p>
        <p className="kv">
          {change && <span>Rating <b>{ratingText(all?.get(section))}</b> ({changeText(change)})</span>}
          <span>Level <b>{state.level} of {maxLevel}</b></span>
          {bestLabel !== undefined && <span>Best <b>{bestLabel}</b></span>}
        </p>
      </div>
    </TrainerLayout>
    </div>
    </>
  );
}

export const lookingAt = (): boolean => !!document.querySelector('.tr-keep[hidden]');

const PALETTE_ROLES: Role[] = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];

export function PiecePalette({
  onPick, selected, emptyLabel,
}: {
  onPick: (p: SBPiece | null) => void;
  selected?: SBPiece | null | 'none';
  emptyLabel?: string;
}) {
  const isSel = (p: SBPiece | null) =>
    selected !== 'none' && selected !== undefined &&
    (p === null ? selected === null : selected !== null && selected.role === p.role && selected.color === p.color);
  return (
    <div className="vpalette">
      {(['white', 'black'] as const).map((color) => (
        <div className="vpalette-row" key={color}>
          {PALETTE_ROLES.map((role) => (
            <button
              key={role} type="button"
              className={`vpalette-btn ${isSel({ role, color }) ? 'sel' : ''}`}
              onClick={() => onPick({ role, color })}
              aria-label={`${color} ${role}`} title={`${color} ${role}`}
            >
              <span className="cg-wrap vpiece-box"><PieceGlyph role={role} color={color} /></span>
            </button>
          ))}
        </div>
      ))}
      {emptyLabel !== undefined && (
        <button type="button" className={`vpalette-btn vpalette-empty ${isSel(null) ? 'sel' : ''}`} onClick={() => onPick(null)}>
          {emptyLabel}
        </button>
      )}
    </div>
  );
}
