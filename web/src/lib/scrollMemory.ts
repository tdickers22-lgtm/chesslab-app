const places = new Map<string, number>();

export function keepPlace(key: string, top: number): void {
  places.delete(key);
  places.set(key, top);
  if (places.size > 50) places.delete(places.keys().next().value as string);
}

export const placeFor = (key: string, back: boolean): number => (back ? places.get(key) ?? 0 : 0);

export function goToPlace(el: HTMLElement, top: number): () => void {
  el.scrollTo(0, top);
  if (!top || el.scrollTop >= top - 1 || typeof ResizeObserver === 'undefined') return () => {};
  const events = ['wheel', 'touchstart', 'keydown'] as const;
  const again = () => { for (const child of el.children) watch.observe(child); el.scrollTo(0, top); if (el.scrollTop >= top - 1) stop(); };
  const watch = new ResizeObserver(again);

  const swap = new MutationObserver(again);
  const timer = window.setTimeout(stop, 5000);
  function stop() {
    watch.disconnect();
    swap.disconnect();
    window.clearTimeout(timer);
    for (const e of events) window.removeEventListener(e, stop);
  }
  for (const e of events) window.addEventListener(e, stop, { passive: true });
  for (const child of el.children) watch.observe(child);
  swap.observe(el, { childList: true, subtree: true });
  return stop;
}
