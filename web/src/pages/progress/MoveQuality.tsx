import { useEffect, useState } from 'react';
import { fetchIpr, type IprView } from '../../lib/progressApi';

export default function MoveQuality() {
  const [view, setView] = useState<IprView | null>(null);

  useEffect(() => {
    let dead = false;
    fetchIpr().then((v) => { if (!dead) setView(v); }).catch(() => {});
    return () => { dead = true; };
  }, []);

  if (!view) return null;
  return (
    <div className="pg-block pg-ipr" data-testid="move-quality">
      <p className="pg-ipr-head">{view.headline}</p>
      {view.rows.length > 0 && (
        <dl className="pg-ipr-rows">
          {view.rows.map((r) => (
            <div key={r.label} className="pg-ipr-row">
              <dt>{r.label}</dt>
              <dd>{r.text}</dd>
            </div>
          ))}
        </dl>
      )}
      {view.note && <p className="pg-ipr-note">{view.note}</p>}
      <p className="pg-hint">How likely you were to pick each move, given how much worse it was than the best one (after Regan and Haworth). The band is how sure the number is.</p>
    </div>
  );
}
