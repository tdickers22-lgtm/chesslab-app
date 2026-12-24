import type { BarReading } from '../lib/liveEngine';
import './analysisboard.css';

export default function EvalBar({ reading, source, orientation, horizontal = false, hidden = null }: {
  reading: BarReading | null;

  source: string;
  orientation: 'white' | 'black';
  horizontal?: boolean;
  hidden?: string | null;
}) {
  const shown = hidden ? null : reading;
  const white = shown ? shown.white : 0.5;
  const whiteEdge = horizontal ? (orientation === 'white' ? 'left' : 'right') : (orientation === 'white' ? 'bottom' : 'top');
  const opposite: Record<string, string> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
  const numEdge = shown?.leader === 'b' ? opposite[whiteEdge] : whiteEdge;
  const label = shown ? `${shown.label}, ${source}` : source;
  return (
    <div className={`evalbar-wrap ${horizontal ? 'h' : 'v'}`}>
      <div
        className={`evalbar ${horizontal ? 'h' : 'v'} white-${whiteEdge}${hidden ? ' hidden' : ''}${shown ? '' : ' empty'}`}
        role="img"
        aria-label={hidden ? `Eval bar: ${hidden}` : shown ? `Eval ${label}` : 'Eval bar, waiting for the engine'}
        title={hidden ?? label}
        data-source={hidden ? 'hidden' : source}
        data-white={Math.round(white * 1000) / 1000}
      >
        <div className="evalbar-fill" style={{ ['--share' as string]: white }} />
        <div className="evalbar-mid" />
        {shown && shown.label && (
          <span className={`evalbar-num edge-${numEdge} ${shown.leader === 'b' ? 'on-black' : 'on-white'}`}>{shown.label}</span>
        )}
      </div>
    </div>
  );
}
