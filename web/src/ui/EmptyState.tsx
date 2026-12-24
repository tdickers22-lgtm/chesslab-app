import type { ReactNode } from 'react';
import './ui.css';

export function EmptyState({ title, body, action }: { title: ReactNode; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="ui-empty">
      <div className="ui-empty-title">{title}</div>
      {body && <div className="ui-empty-body">{body}</div>}
      {action}
    </div>
  );
}

export default EmptyState;
