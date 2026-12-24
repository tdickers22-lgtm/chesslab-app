import type { ReactNode } from 'react';
import './ui.css';

export function Spinner({ label = 'Loading' }: { label?: ReactNode }) {
  return (
    <span className="ui-spinner" role="status" aria-live="polite">
      <span className="ui-spinner-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

export default Spinner;
