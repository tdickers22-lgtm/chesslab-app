export const AWAY_MS = 30 * 60_000;
export const pageState = (hidden: boolean, sinceTouchMs: number): 'visible' | 'hidden' =>
  (hidden || sinceTouchMs >= AWAY_MS ? 'hidden' : 'visible');
