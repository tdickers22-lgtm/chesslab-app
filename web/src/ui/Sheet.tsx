import { useEffect, useRef, type ReactNode } from 'react';
import { keepKeys } from '../lib/keys';
import './ui.css';

export function Sheet({ open, onClose, title, children, actions }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="ui-sheet-backdrop" onClick={onClose}>
      <div className="ui-sheet" role="dialog" aria-modal="true" tabIndex={-1} ref={ref} onClick={(e) => e.stopPropagation()} onKeyDown={keepKeys}>
        <div className="ui-sheet-head">
          <h2 className="ui-sheet-title">{title}</h2>
          {actions}
          <button type="button" className="ui-btn quiet sm" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export default Sheet;
