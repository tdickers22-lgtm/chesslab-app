import { ratingText, sectionOfTheme } from '../../../../shared/ratings';
import { useRatings } from '../../lib/ratings';
import { errText } from '../../lib/api';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  bucketDate, cachedGet, monthTicks, plain, pointsPerGame, smooth, themeName, trainTheme,
  type ModelReport, type Phase, type ProgressReport, type ThemeTrajectory,
} from '../../lib/progressApi';
import { LEAK_LABEL, type PointsLost } from '../../../../shared/leaks';
import { ButtonLink } from '../../ui/Button';
import Spinner from '../../ui/Spinner';

type Tone = 'accent' | 'danger' | 'blue' | 'good';

function TrendChart({ title, hint, buckets, values, tone, good, fmt }: {
  title: string; hint?: string; buckets: string[]; values: number[]; tone: Tone; good: 'up' | 'down'; fmt: (n: number) => string;
}) {
  if (values.length < 2) {
    return (
      <div className="pg-block">
        <h3 className="pg-block-title">{title}</h3>
        <div className="pg-empty">Not enough games over time yet.</div>
      </div>
    );
  }
  const W = 640, H = 150, L = 34, R = 10, T = 14, B = 22;
  const lo = Math.min(...values), hi = Math.max(...values);
  const span = hi - lo || 1;
  const y0 = Math.max(0, lo - span * 0.18);
  const y1 = hi + span * 0.18;
  const x = (i: number) => L + (i * (W - L - R)) / (values.length - 1);
  const y = (v: number) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0 || 1));
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `M${x(0).toFixed(1)},${y(y0).toFixed(1)} ${values.map((v, i) => `L${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} L${x(values.length - 1).toFixed(1)},${y(y0).toFixed(1)} Z`;

  const mid = Math.floor(values.length / 2);
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  const delta = mean(values.slice(mid)) - mean(values.slice(0, mid));
  const flat = Math.abs(delta) < span * 0.05;
  const better = good === 'up' ? delta > 0 : delta < 0;
  const cur = values[values.length - 1];

  return (
    <div className="pg-block">
      <div className="pg-block-head">
        <div>
          <h3 className="pg-block-title">{title}</h3>
          {hint && <div className="pg-hint">{hint}</div>}
        </div>
        <div className="pg-cur">
          <span className={`pg-cur-v pg-text-${tone}`}>{fmt(cur)}</span>
          <span className={`pg-delta ${flat ? 'flat' : better ? 'good' : 'bad'}`}>{flat ? 'flat' : `${delta >= 0 ? '+' : ''}${fmt(delta)}`}</span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className={`pg-svg pg-chart pg-tone-${tone}`} role="img" aria-label={title}>
        {[y0, (y0 + y1) / 2, y1].map((gv, k) => (
          <g key={k}>
            <line x1={L} x2={W - R} y1={y(gv)} y2={y(gv)} className={k === 0 ? 'pg-grid base' : 'pg-grid'} />
            <text x={L - 5} y={y(gv) + 3} textAnchor="end" className="pg-axis">{fmt(gv)}</text>
          </g>
        ))}
        {monthTicks(buckets).map((t) => (
          <text key={t.i} x={x(t.i)} y={H - 6} textAnchor="middle" className="pg-axis">{t.label}</text>
        ))}
        <path d={area} className="pg-area" />
        <path d={line} className="pg-line" />
        {values.map((v, i) => (
          <g key={i}>
            <title>{`${bucketDate(buckets[i]).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}: ${fmt(v)}`}</title>
            <circle cx={x(i)} cy={y(v)} r={values.length > 30 ? 0 : 2.2} className="pg-pt" />
          </g>
        ))}
      </svg>
    </div>
  );
}

const first = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const PHASES: Phase[] = ['opening', 'middlegame', 'endgame'];

function PhaseTrendChart({ data: weekly, games }: { data: ProgressReport['phaseTrend']; games: ReadonlyMap<string, number> }) {
  const data = weekly.map((d) => ({ phase: d.phase, points: smooth(d.points.map((p) => ({ week: p.week, value: p.rate, games: games.get(p.week) ?? 0 }))) }));
  const any = data.find((d) => d.points.length >= 2);
  if (!any) return null;
  const buckets = any.points.map((p) => p.week);
  const hi = Math.max(...data.flatMap((d) => d.points.map((p) => p.value)), 0.1);
  const W = 640, H = 160, L = 30, R = 10, T = 14, B = 22;
  const y1 = hi * 1.1;
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(1, buckets.length - 1);
  const y = (v: number) => T + (H - T - B) * (1 - v / (y1 || 1));
  return (
    <div>
      <div className="pg-hint">Mistakes and blunders a game over time. Lower is better.</div>
      <svg viewBox={`0 0 ${W} ${H}`} className="pg-svg pg-chart" role="img" aria-label="Mistakes per game by phase">
        {[0, y1 / 2, y1].map((gv, k) => (
          <g key={k}>
            <line x1={L} x2={W - R} y1={y(gv)} y2={y(gv)} className={k === 0 ? 'pg-grid base' : 'pg-grid'} />
            <text x={L - 5} y={y(gv) + 3} textAnchor="end" className="pg-axis">{gv.toFixed(1)}</text>
          </g>
        ))}
        {monthTicks(buckets).map((t) => (
          <text key={t.i} x={x(t.i)} y={H - 6} textAnchor="middle" className="pg-axis">{t.label}</text>
        ))}
        {data.map((d) => (d.points.length < 2 ? null : (
          <path key={d.phase} d={d.points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')} className={`pg-line pg-phase-${d.phase}`} />
        )))}
      </svg>
      <div className="pg-legend">
        {PHASES.map((p) => <span key={p}><i className={`pg-key pg-phase-${p}`} />{p}</span>)}
      </div>
    </div>
  );
}

function ThemeSpark({ t, games }: { t: ThemeTrajectory; games: ReadonlyMap<string, number> }) {
  const vals = smooth(t.points.map((p) => ({ week: p.week, value: p.mistakeRate, games: games.get(p.week) ?? 0 }))).map((p) => p.value);
  const W = 200, H = 46, P = 3;
  const hi = Math.max(...vals, 0.01);
  const x = (i: number) => P + (i * (W - 2 * P)) / Math.max(1, vals.length - 1);
  const y = (v: number) => P + (H - 2 * P) * (1 - v / (hi || 1));
  const tone = t.trend === 'improving' ? 'good' : t.trend === 'worsening' ? 'danger' : 'muted';
  const line = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = vals.length ? `M${x(0).toFixed(1)},${(H - P).toFixed(1)} ${vals.map((v, i) => `L${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} L${x(vals.length - 1).toFixed(1)},${(H - P).toFixed(1)} Z` : '';
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  return (
    <div className="pg-theme">
      <div className="pg-theme-head">
        <span className="pg-theme-name">{themeName(t.theme, true)}</span>
        <span className={`pg-trend-tag ${t.trend}`}>{t.trend === 'insufficient' ? 'new' : t.trend}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className={`pg-svg pg-spark pg-tone-${tone}`} preserveAspectRatio="none" role="img" aria-label={`${themeName(t.theme)} over time`}>
        <path d={area} className="pg-area" />
        <path d={line} className="pg-line" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="pg-hint">
        {t.trend === 'insufficient' ? `${t.total} mistakes tagged` : `${pct(t.older)} to ${pct(t.recent)} of games, older half to recent half`}
      </div>
    </div>
  );
}

export default function PointsSection() {
  const [prog, setProg] = useState<ProgressReport | null>(null);
  const [report, setReport] = useState<ModelReport | null>(null);
  const [leaks, setLeaks] = useState<PointsLost | null>(null);
  const [err, setErr] = useState<string | null>(null), ratings = useRatings();

  useEffect(() => {
    let dead = false;
    const fail = (e: unknown) => { if (!dead) setErr(errText(e)); };
    cachedGet<ProgressReport>('/progress').then((d) => { if (!dead) setProg(d); }).catch(fail);
    cachedGet<ModelReport>('/model/report').then((d) => { if (!dead) setReport(d); }).catch(fail);
    cachedGet<PointsLost>('/progress/points').then((d) => { if (!dead) setLeaks(d); }).catch(() => { if (!dead) setLeaks({ leaks: [], untaggedShare: 0, games: 0 }); });
    return () => { dead = true; };
  }, []);

  const phase = useMemo(() => {
    const by: Record<Phase, { inaccuracy: number; mistake: number; blunder: number; wpLost: number }> = {
      opening: { inaccuracy: 0, mistake: 0, blunder: 0, wpLost: 0 },
      middlegame: { inaccuracy: 0, mistake: 0, blunder: 0, wpLost: 0 },
      endgame: { inaccuracy: 0, mistake: 0, blunder: 0, wpLost: 0 },
    };
    let total = 0;
    for (const r of report?.phases ?? []) {
      if (!by[r.phase]) continue;
      by[r.phase][r.severity] += r.n;
      by[r.phase].wpLost += r.wpLost ?? 0;
      total += r.wpLost ?? 0;
    }
    const worst = PHASES.reduce<Phase | null>((w, p) => (by[p].wpLost > (w ? by[w].wpLost : 0) ? p : w), null);
    return { by, total, worst };
  }, [report]);

  const ranked = useMemo(() => [...(leaks?.leaks ?? [])].filter((l) => l.L > 0).sort((a, b) => b.L - a.L), [leaks]);
  const maxL = Math.max(0.0001, ...ranked.map((l) => l.L + l.se));
  const motifs = (report?.weaknesses ?? []).slice(0, 6);
  const maxShare = Math.max(0.0001, ...motifs.map((w) => w.costShare));

  if (err && !prog && !report) return <p className="pg-err">Could not load where your points go: {err}</p>;
  if (!prog || !report) return <Spinner label="Adding up your games" />;

  const hasHistory = prog.accuracyByWeek.length >= 2, games = new Map(prog.blundersPerGame.map((w) => [w.week, w.games]));
  const accuracy = smooth(prog.accuracyByWeek.map((w) => ({ week: w.week, value: w.avg, games: w.games })));
  const blunders = smooth(prog.blundersPerGame.map((w) => ({ week: w.week, value: w.blundersPerGame, games: w.games })));
  const by = prog.accuracyByWeek.length > accuracy.length ? 'month' : 'week';

  return (
    <>
      <p className="pg-lede">
        {plain(prog.headline)}{' '}
        <span className="pg-hint">Across {prog.totals.analyzedGames.toLocaleString()} analysed games over {prog.totals.weeks} weeks, recent half against the earlier half.</span>
      </p>

      <div className="pg-block">
        <h3 className="pg-block-title">Where your points go</h3>
        <div className="pg-hint">Points lost a game (1 point is a whole game){leaks?.games ? `, over your last ${leaks.games.toLocaleString('en-US')} analysed games at about your rating` : ''}. The faint end of a bar is how unsure the number is. Click a line to solve those positions.</div>
        {leaks === null ? <Spinner label="Counting" /> : ranked.length === 0 ? (
          <div className="pg-empty">Too few analysed games to say yet.</div>
        ) : (
          <div className="pg-bars">
            {ranked.map((l) => (
              <div key={l.leak} className="pg-bar-row">
                <Link className="pg-bar-label" to={`/puzzles/mistakes?pool=filtered&leak=${l.leak}`} title="Solve these positions from your games">{first(LEAK_LABEL[l.leak] ?? l.leak)}</Link>
                <span className="pg-bar-track" title={`${l.L.toFixed(3)} ± ${l.se.toFixed(3)} a game`}>
                  <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="pg-bar-svg" aria-hidden="true">
                    <rect x="0" y="0" width={(100 * l.L) / maxL} height="10" className="pg-bar-fill" />
                    <rect x={(100 * l.L) / maxL} y="0" width={(100 * Math.min(l.se, maxL - l.L)) / maxL} height="10" className="pg-bar-se" />
                  </svg>
                </span>
                <span className="pg-bar-v">{pointsPerGame(l.L)}</span>
              </div>
            ))}
          </div>
        )}
        {leaks && leaks.untaggedShare > 0 && (
          <p className="pg-hint pg-gap">{Math.round(leaks.untaggedShare * 100)}% of the points you lose come from moves that no puzzle theme fits.</p>
        )}
      </div>

      <div className="pg-grid2">
        <div className="pg-block">
          <h3 className="pg-block-title">By phase</h3>
          <div className="pg-hint">Share of the expected score your moves gave away.</div>
          <div className="pg-phases">
            {PHASES.map((p) => {
              const r = phase.by[p];
              return (
                <div key={p} className={`pg-phase${phase.worst === p ? ' worst' : ''}`}>
                  <span className="pg-phase-name">{p}</span>
                  <span className="pg-phase-big">{phase.total > 0 ? `${Math.round((r.wpLost / phase.total) * 100)}%` : 'n/a'}</span>
                  {([[r.blunder, 'blunders'], [r.mistake, 'mistakes'], [r.inaccuracy, 'inaccuracies']] as const).map(([n, what]) => <span key={what} className="pg-hint">{n.toLocaleString('en-US')} {what}</span>)}
                </div>
              );
            })}
          </div>
          {hasHistory && <PhaseTrendChart data={prog.phaseTrend} games={games} />}
        </div>

        <div className="pg-block">
          <h3 className="pg-block-title">By theme</h3>
          <div className="pg-hint">Share of the expected score you lose to each tactic. Your puzzle results on it count in the order.</div>
          {motifs.length === 0 ? <div className="pg-empty">None measured yet.</div> : (
            <div className="pg-motifs">
              {motifs.map((w) => (
                <div key={w.theme} className="pg-motif">
                  <span className="pg-motif-name">{themeName(w.theme, true)}</span>
                  <span className="pg-bar-track" title={`Your rating in ${themeName(w.theme, true)}: ${ratingText(ratings?.get(sectionOfTheme(w.theme) ?? ''))}`}>
                    <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="pg-bar-svg" aria-hidden="true">
                      <rect x="0" y="0" width={(100 * w.costShare) / maxShare} height="10" className="pg-bar-fill" />
                    </svg>
                  </span>
                  <span className="pg-bar-v">{(w.costShare * 100).toFixed(1)}%</span>
                  <ButtonLink to={`/puzzles?theme=${encodeURIComponent(trainTheme(w.theme))}`} variant="secondary" size="sm">Train</ButtonLink>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {hasHistory ? (
        <>
          <div className="pg-grid2">
            <TrendChart title="Accuracy" hint={`chess.com's accuracy by ${by}. Higher is better.`}
              buckets={accuracy.map((a) => a.week)} values={accuracy.map((a) => a.value)}
              tone="accent" good="up" fmt={(n) => n.toFixed(1)} />
            <TrendChart title="Blunders per game" hint={`By ${by}. Lower is better.`}
              buckets={blunders.map((b) => b.week)} values={blunders.map((b) => b.value)}
              tone="danger" good="down" fmt={(n) => n.toFixed(2)} />
          </div>
          <div className="pg-block">
            <h3 className="pg-block-title">Is it getting better?</h3>
            <div className="pg-hint">Share of games where each tactic cost you. A falling line is good.</div>
            {prog.themeTrajectory.length === 0 ? <div className="pg-empty">None yet.</div> : (
              <div className="pg-themes">{prog.themeTrajectory.map((t) => <ThemeSpark key={t.theme} t={t} games={games} />)}</div>
            )}
          </div>
        </>
      ) : (
        <div className="pg-empty">A few weeks of analysed games will show whether it gets better. <Link to="/games">See your games</Link></div>
      )}
    </>
  );
}
