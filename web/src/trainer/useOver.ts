import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { OverPuzzle } from '../pages/Analysis';
import './trainer.css';

export type OverBoard = Pick<OverPuzzle, 'fen' | 'line' | 'side' | 'at' | 'orientation'>;

export function useOver() {
  const [over, setOver] = useState<OverBoard | null>(null);
  const open = useCallback((o: OverBoard) => {
    window.history.pushState({ ...window.history.state, overPuzzle: true }, '');
    setOver(o);
  }, []);
  const close = useCallback(() => { if (window.history.state?.overPuzzle) window.history.back(); else setOver(null); }, []);

  const drop = useCallback(() => setOver(null), []);

  const scrolled = useRef(0);
  useLayoutEffect(() => {
    const page = over ? document.querySelector('main') : null;
    if (!page) return;
    scrolled.current = page.scrollTop; page.scrollTo(0, 0);
    return () => page.scrollTo(0, scrolled.current);
  }, [over]);
  useEffect(() => {
    if (!over) return;
    const pop = () => setOver(null);
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, [over]);
  return { over, open, close, drop };
}
