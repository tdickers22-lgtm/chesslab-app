import { useEffect, useRef } from 'react';
import { loadPlayer, type PlayerView } from '../../lib/player';
import { ButtonLink } from '../../ui/Button';

export const isStarting = (p: PlayerView | null): boolean => !!p && (p.starter > 0 || p.import.running);
const n = (x: number, one: string, many: string) => `${x.toLocaleString('en-US')} ${x === 1 ? one : many}`;

export default function Starting({ player, onMore }: { player: PlayerView; onMore: () => void }) {
  const seen = useRef(player.analysed);
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') loadPlayer().catch(() => {  }); }, 4000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => { if (player.analysed !== seen.current) { seen.current = player.analysed; onMore(); } }, [player.analysed, onMore]);

  const { import: im, analysed, starter } = player;
  const goal = analysed + starter, few = Math.min(goal, im.games);
  return (
    <section className="today-next" aria-labelledby="today-start-title">
      <h2 id="today-start-title">Getting to know your games</h2>
      <p>
        {im.error ? `chess.com does not answer right now. It tries again by itself. ${n(im.games, 'game', 'games')} so far.`
          : im.running ? `${n(im.games, 'game', 'games')} so far, more are coming in.` : `All ${n(im.games, 'game', 'games')} are here.`}
        {starter > 0 && few > 0 && ` ${analysed} of the first ${few} analysed.`}
      </p>
      {starter > 0 && few > 0 && <progress value={analysed} max={few} aria-label={`${analysed} of ${few} analysed`} />}
      <p className="ui-muted">Your mistakes and lost games show up here as it goes. Keep ChessLab open.</p>
      <div className="ui-row"><ButtonLink to="/puzzles">Solve puzzles meanwhile</ButtonLink></div>
    </section>
  );
}
