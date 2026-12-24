import type { ReactNode } from 'react';
import './ui.css';

export function TrainerLayout({ board, evalBar, flatEval, strip, actions, className, children }: {
  board: ReactNode;

  evalBar?: ReactNode;

  flatEval?: boolean;

  strip?: ReactNode;

  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={`tl${className ? ` ${className}` : ''}`}>
      <div className="tl-board">
        <div className={`tl-eval${flatEval ? ' flat' : ''}`}>{evalBar}</div>
        <div className="tl-sq">{board}</div>
        <div className="tl-strip">{strip}</div>
      </div>
      <div className="tl-side">
        <div className="tl-panel">{children}</div>
        {actions && <div className="tl-actions">{actions}</div>}
      </div>
    </div>
  );
}

export default TrainerLayout;
