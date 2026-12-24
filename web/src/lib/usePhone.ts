import { useSyncExternalStore } from 'react';

const QUERY = '(max-width: 760px)';
const mq = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null);

export function usePhone(): boolean {
  return useSyncExternalStore((f) => { const m = mq(); m?.addEventListener('change', f); return () => m?.removeEventListener('change', f); }, () => mq()?.matches ?? false, () => false);
}
