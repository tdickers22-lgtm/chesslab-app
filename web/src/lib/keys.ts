import type { KeyboardEvent as ReactKey } from 'react';

export function keepKeys(e: ReactKey): void {
  if (e.key !== 'Escape' && !e.metaKey && !e.ctrlKey) e.nativeEvent.stopPropagation();
}
