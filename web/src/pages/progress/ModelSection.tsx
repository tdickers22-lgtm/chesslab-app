import { useEffect, useState } from 'react';
import { cachedGet, monthTicks, plain, themeName, type TransferScorecard, type TrendSeries, type Verdict } from '../../lib/progressApi';
import {
  AssumptionValue, curriculumStanding, errText, fmtMv, LEAK_LABEL, ProvenanceBadge, TRANSFER_LINE,
  type Assumption, type Provenance,
} from '../session/SessionChooser';
import { Segmented } from '../../ui/Tabs';
import Spinner from '../../ui/Spinner';
import '../session/session.css';

const CHIP_LABEL: Record<Verdict, string> = { improving: 'improving', flat: 'flat', worsening: 'worsening', insufficient: 'not enough data' };

function HeadTile({ title, weeks, series, good, fmt }: {
  title: string; weeks: string[]; series: TrendSeries; good: 'up' | 'down'; fmt: (n: number) => string;
}) {
  const idx = new Map(weeks.map((w, i) => [w, i]));
  const pts = series.points.filter((p) => idx.has(p.week));
  const W = 170, H = 34, P = 3;
  const vals = pts.map((p) => p.value);
  const lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 0;
  const span = hi - lo || 1;
  const x = (w: string) => P + ((idx.get(w) ?? 0) * (W - 2 * P)) / Math.max(1, weeks.length - 1);
  const y = (v: number) => P + (H - 2 * P) * (1 - (v - lo) / span);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.week).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const d = series.delta;
  const cls = d === null || Math.abs(d) < span * 0.02 ? 'flat' : (good === 'up' ? d > 0 : d < 0) ? 'good' : 'bad';
  return (
    <div className="pg-tile">
      <div className="pg-tile-top">
        <span className="pg-tile-v">{series.current !== null ? fmt(series.current) : 'n/a'}</span>
        {d !== null && <span className={`pg-delta ${cls}`}>{`${d >= 0 ? '+' : ''}${fmt(d)}`}</span>}
      </div>
      <div className="pg-tile-l">{title}</div>
      {pts.length >= 2 ? (
        <svg viewBox={`0 0 ${W} ${H}`} className="pg-svg pg-tile-spark pg-tone-blue" preserveAspectRatio="none" role="img" aria-label={`${title} trend`}>
          <path d={line} className="pg-line" vectorEffect="non-scaling-stroke" />
        </svg>
      ) : <div className="pg-hint">not enough weeks yet</div>}
    </div>
  );
}

function DualChart({ weeks, dose, rate, name }: { weeks: string[]; dose: number[]; rate: (number | null)[]; name: string }) {
  const W = 640, H = 104, L = 30, R = 26, T = 8, B = 18;
  const innerW = W - L - R, innerH = H - T - B;
  const maxDose = Math.max(...dose, 1);
  const maxRate = Math.max(...rate.filter((v): v is number => v !== null), 0.1);
  const x = (i: number) => L + (i * innerW) / Math.max(1, weeks.length - 1);
  const bw = Math.max(2, innerW / weeks.length - 2);
  const yD = (v: number) => T + innerH * (1 - v / maxDose);
  const yR = (v: number) => T + innerH * (1 - v / maxRate);
  let line = '';
  let pen = false;
  rate.forEach((v, i) => {
    if (v === null) { pen = false; return; }
    line += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${yR(v).toFixed(1)} `;
    pen = true;
  });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="pg-svg pg-dual" role="img" aria-label={`${name}: training dose against in game mistake rate`}>
      <line x1={L} x2={W - R} y1={T + innerH} y2={T + innerH} className="pg-grid base" />
      <line x1={L} x2={W - R} y1={T} y2={T} className="pg-grid" />
      <text x={L - 5} y={T + 4} textAnchor="end" className="pg-axis pg-fill-danger">{maxRate.toFixed(1)}</text>
      <text x={W - R + 5} y={T + 4} textAnchor="start" className="pg-axis pg-fill-accent">{maxDose}</text>
      {monthTicks(weeks).map((t) => <text key={t.i} x={x(t.i)} y={H - 5} textAnchor="middle" className="pg-axis">{t.label}</text>)}
      {dose.map((v, i) => (v > 0 ? <rect key={i} x={x(i) - bw / 2} y={yD(v)} width={bw} height={T + innerH - yD(v)} rx="1" className="pg-dose" /> : null))}
      <path d={line.trim()} className="pg-rate-line" />
      {rate.map((v, i) => (v !== null ? <circle key={i} cx={x(i)} cy={yR(v)} r="1.5" className="pg-rate-pt" /> : null))}
      {weeks.map((wk, i) => (
        <rect key={wk} x={x(i) - innerW / weeks.length / 2} y={0} width={innerW / weeks.length} height={H} className="pg-hit">
          <title>{`week of ${wk}\ntrained: ${dose[i]} puzzle${dose[i] === 1 ? '' : 's'}\nin game: ${rate[i] === null ? 'no analysed games' : `${rate[i]} per 100 moves`}`}</title>
        </rect>
      ))}
    </svg>
  );
}

function Scorecard() {
  const [data, setData] = useState<TransferScorecard | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let dead = false;
    cachedGet<TransferScorecard>('/transfer/scorecard').then((d) => { if (!dead) setData(d); }).catch((e) => { if (!dead) setErr(errText(e)); });
    return () => { dead = true; };
  }, []);
  if (err) return <p className="pg-err">Could not load the transfer scorecard: {err}</p>;
  if (!data) return <Spinner label="Matching training against games" />;

  return (
    <>
      <p className="pg-lede">
        {plain(data.headline)}{' '}
        <span className="pg-hint">
          {data.totals.attempts.toLocaleString()} rated puzzle attempts against {data.totals.userMoves.toLocaleString()} analysed moves
          in {data.totals.analyzedGames.toLocaleString()} games, over {data.totals.weeks} weeks.
        </span>
      </p>
      <p className="pg-caveat">{plain(data.note)}</p>
      <div className="pg-tiles three">
        <HeadTile title="Rapid rating" weeks={data.weeks} series={data.overall.rapid} good="up" fmt={(n) => String(Math.round(n))} />
        <HeadTile title="Puzzle rating" weeks={data.weeks} series={data.overall.puzzle} good="up" fmt={(n) => String(Math.round(n))} />
        <HeadTile title="Blunders per 100 moves" weeks={data.weeks} series={data.overall.blunders} good="down" fmt={(n) => n.toFixed(2)} />
      </div>

      <div className="pg-block">
        <h3 className="pg-block-title">Theme by theme</h3>
        <div className="pg-hint">Bars: puzzles you did per week (right). Line: how often it cost you in your games, per 100 analysed moves (left). Training helps when busy weeks come before a falling line.</div>
        {data.themes.length > 0 ? (
          <div className="tr-rows">
            {data.themes.map((t) => (
              <div key={t.theme} className="tr-row">
                <div>
                  <div className="tr-row-head">
                    <span className="tr-name">{themeName(t.theme, true)}</span>
                    <span className={`pg-trend-tag ${t.verdict}`}>{CHIP_LABEL[t.verdict]}</span>
                  </div>
                  <div className="pg-hint">{t.attempts} puzzles trained, {t.occurrences} times in your games</div>
                  {t.olderRate !== null && t.recentRate !== null && (
                    <div className="pg-hint">{t.olderRate.toFixed(2)} to {t.recentRate.toFixed(2)} per 100 moves, older half to recent half</div>
                  )}
                  <div className="tr-reason">{plain(t.reason)}</div>
                  {t.verdict !== 'insufficient' && t.effectPer10 !== null && t.effectPer10 !== 0 && (
                    <div className={`tr-effect ${t.effectPer10 < 0 ? 'pg-text-good' : 'pg-text-danger'}`}>
                      About {Math.abs(t.effectPer10).toFixed(2)} {t.effectPer10 < 0 ? 'fewer' : 'more'} per 100 moves for every 10 puzzles trained
                      <span className="pg-hint">, suggestive, not causal</span>
                    </div>
                  )}
                </div>
                <div className="tr-chart"><DualChart weeks={data.weeks} dose={t.dose} rate={t.rate} name={themeName(t.theme, true)} /></div>
              </div>
            ))}
          </div>
        ) : (
          <div className="pg-empty">No theme has 10 rated puzzle attempts yet, which the scorecard needs before it can say anything honest.</div>
        )}
      </div>

      {data.unmeasured.length > 0 && (
        <div className="pg-block">
          <h3 className="pg-block-title">Trained, but not measurable in games</h3>
          <div className="pg-hint">These puzzle tags describe length or source, not a motif the game analyser can count.</div>
          <div className="pg-chips">
            {data.unmeasured.map((u) => <span key={u.theme} className="tag">{themeName(u.theme, true)}, {u.attempts}</span>)}
          </div>
        </div>
      )}
    </>
  );
}

interface ValueActivity {

  id: string; kind: string; title?: string;
  rho: number; sigmaLog: number; lcb: number; tau: number; mu: number;
  muBasis: Provenance; alpha: number; M: number; mCapSource: string; mv0: number;
  mvCurve?: Array<{ m: number; mv: number }>;
}
interface ValuePayload {
  leaks: Array<{ leak: string; L: number; se: number; x: number; state?: string; phase?: string; sigmaLead?: number | null; gamesUntilVerdict?: number | null }>;
  untaggedShare: number;
  activities: ValueActivity[];
  play: { bPlay: number; survival: Array<{ k: number; c: number }> };
  clock: { flagRate: number; scoreGap: number; n: number; ceilingElo: number; retired: boolean };
  params: Record<string, number>;
  mvFloor: number;
  planFloor?: number;
  planFloorFraction?: number;
  designMatrixRank: { pairs: number; estimable: number; note: string };
  transferPosteriors: Array<{ activity: string; leak: string; rhoMean: number; rhoSigmaLog: number; nCheckpoints: number; basis: Provenance }>;
  assumptions?: Assumption[];

  arm?: string;
  learningProgress?: { sessions: number; blocks: number; checkpoints: number };
}

function Spark({ points, label }: { points: number[]; label: string }) {
  if (points.length < 2) return <span className="pg-hint">n/a</span>;
  const W = 90, H = 22, P = 2;
  const hi = Math.max(...points), lo = Math.min(...points, 0);
  const span = hi - lo || 1;
  const d = points.map((v, i) => `${i ? 'L' : 'M'}${(P + (i * (W - 2 * P)) / (points.length - 1)).toFixed(1)},${(P + (H - 2 * P) * (1 - (v - lo) / span)).toFixed(1)}`).join(' ');
  return (
    <svg className="ss-diag-spark pg-tone-accent" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} preserveAspectRatio="none">
      <path d={d} className="pg-line" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const num = (v: number, dp = 4) => (Number.isFinite(v) ? v.toFixed(dp) : 'n/a');

function SessionModel() {
  const [v, setV] = useState<ValuePayload | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let dead = false;
    cachedGet<ValuePayload>('/session/value').then((d) => { if (!dead) setV(d); }).catch((e: unknown) => { if (!dead) setErr(errText(e)); });
    return () => { dead = true; };
  }, []);
  if (err) return <p className="pg-err">Could not load the model diagnostics: {err}</p>;
  if (!v) return <Spinner label="Reading the session model" />;
  const floor = v.planFloor ?? v.mvFloor;

  return (
    <div className="ss-diag">
      <div className="pg-block">
        <h3 className="pg-block-title">What the session model believes, and how much of it is measured</h3>
        <div className="pg-hint">
          These numbers decide what a session contains. Two of them are assumed and carry most of the weight:
          H (how many effective minutes a leak absorbs) and RHO_BASE (how much of lab work reaches a rated game).
          Neither has an observation behind it.
        </div>
        <p className="ss-fine">{TRANSFER_LINE}</p>
        <div className="ss-diag-rank">
          <b>{v.designMatrixRank.estimable}</b>
          <span>of {v.designMatrixRank.pairs} activity and leak pairs vary enough to be estimated at all. {plain(v.designMatrixRank.note)}</span>
        </div>
        <p className="ss-fine">
          {v.learningProgress ? `${v.learningProgress.sessions} finished sessions, ${v.learningProgress.blocks} blocks with an outcome and ${v.learningProgress.checkpoints} transfer checkpoints so far. ` : ''}
          {v.arm ? `This week's control arm is ${v.arm}. It halves one side's block ceiling on purpose, so minutes per leak vary week to week and the transfer question can one day be answered. It is not advice and never explains what a session contains.` : ''}
        </p>
      </div>

      <div className="pg-block">
        <h3 className="pg-block-title">Leak inventory</h3>
        <div className="pg-hint">
          Win chance lost per game, split so nothing is counted twice. Recency saturation is a rotation device: it records
          how much recent time a leak has absorbed so the planner stops repeating the same block. It is capped at 0.5 and
          it is not progress. Only a new measurement over new analysed games can claim progress.
        </div>
        <div className="pg-table-wrap">
          <table className="data ss-diag-table">
            <thead><tr><th>Leak</th><th>Lost a game</th><th>SE</th><th>Recency saturation</th><th>State</th><th>Sigma lead</th><th>Games to verdict</th></tr></thead>
            <tbody>
              {[...v.leaks].sort((a, b) => b.L - a.L).map((l) => (
                <tr key={l.leak}>
                  <td className="ss-diag-name">{LEAK_LABEL[l.leak] ?? l.leak}</td>
                  <td>{num(l.L)}</td>
                  <td>{num(l.se)}</td>
                  <td>{num(l.x, 2)}</td>
                  <td>{l.state ?? l.phase ?? 'binding'}</td>
                  <td>{typeof l.sigmaLead === 'number' ? `${l.sigmaLead.toFixed(1)} σ` : 'n/a'}</td>
                  <td>{typeof l.gamesUntilVerdict === 'number' ? l.gamesUntilVerdict : 'n/a'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="pg-block">
        <h3 className="pg-block-title">Activities</h3>
        <div className="pg-hint">
          Marginal value at the first minute, in Elo per minute of model units, and how it decays across a block. The plan
          schedules an activity only while its next minute is worth at least {Math.round((v.planFloorFraction ?? 0.1) * 100)}% of
          the best activity's first minute ({fmtMv(floor)} today).
        </div>
        <div className="ss-left ss-curriculum">{plain(curriculumStanding(v.activities.find((a) => a.kind === 'study') ?? null, floor))}</div>
        <div className="pg-table-wrap">
          <table className="data ss-diag-table">
            <thead><tr><th>Activity</th><th>MV at 0</th><th>Decay</th><th>rho</th><th>sigma log</th><th>LCB</th><th>tau</th><th>mu</th><th>alpha</th><th>Max block</th></tr></thead>
            <tbody>
              {[...v.activities].sort((a, b) => b.mv0 - a.mv0).map((a) => (
                <tr key={a.id} className={a.mv0 < floor ? 'is-below' : ''}>
                  <td className="ss-diag-name">{a.id}</td>
                  <td>{num(a.mv0, 5)}</td>
                  <td><Spark points={(a.mvCurve ?? []).map((p) => p.mv)} label={`${a.id} marginal value against minutes`} /></td>
                  <td>{num(a.rho, 3)}</td>
                  <td>{num(a.sigmaLog, 2)}</td>
                  <td>{num(a.lcb, 3)}</td>
                  <td>{num(a.tau, 1)}</td>
                  <td>{num(a.mu, 2)} <ProvenanceBadge basis={a.muBasis} /></td>
                  <td>{num(a.alpha, 2)}</td>
                  <td>{num(a.M, 0)} <em className="ss-n">{a.mCapSource}</em></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="pg-block">
        <h3 className="pg-block-title">Play and the clock</h3>
        <div className="pg-hint">Play is the one relation measured directly in Elo, tapered by how many games you actually play on a day. That taper is why play cannot eat the session.</div>
        <div className="ss-diag-rank">
          <b>{num(v.play.bPlay, 3)}</b>
          <span>Elo per rated game, shrunk toward a prior that encodes the motivation confound.</span>
          <Spark points={v.play.survival.map((s) => s.c)} label="share of active days reaching k games" />
        </div>
        <p className="ss-fine">
          Clock: {(v.clock.flagRate * 100).toFixed(1)}% of games under two minutes at move 30 (n={v.clock.n}), scoring
          {' '}{(v.clock.scoreGap * 100).toFixed(1)} points worse when it happens. The protocol retires itself at a flag rate
          under 5%{v.clock.retired ? ' and is retired now' : ''}.
        </p>
      </div>

      <div className="pg-block">
        <h3 className="pg-block-title">Parameter ledger</h3>
        <div className="pg-hint">Every number the plan rests on, and what it rests on. An assumed parameter shows the width its prior implies, never a narrower one.</div>
        <div className="pg-table-wrap">
          {v.assumptions && v.assumptions.length > 0 ? (
            <table className="data ss-ledger">
              <thead><tr><th>Parameter</th><th>Value</th><th>Basis</th><th>What it rests on</th></tr></thead>
              <tbody>
                {v.assumptions.map((a) => (
                  <tr key={a.param} className={a.loadBearing ? 'is-load' : ''}>
                    <td className="mono">{a.param}{a.loadBearing && <span className="ss-flag">load bearing</span>}</td>
                    <td className="mono"><AssumptionValue a={a} /></td>
                    <td><ProvenanceBadge basis={a.basis} />{a.n ? <em className="ss-n"> n={a.n}</em> : null}</td>
                    <td className="ss-ledger-note">{plain(a.note)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="data ss-diag-table">
              <thead><tr><th>Parameter</th><th>Value</th></tr></thead>
              <tbody>
                {Object.entries(v.params).map(([k, val]) => (
                  <tr key={k}><td className="mono ss-diag-name">{k}</td><td>{typeof val === 'number' ? num(val, 4) : String(val)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="pg-block">
        <h3 className="pg-block-title">Transfer posteriors</h3>
        <div className="pg-hint">Until a 90% interval excludes the prior mean, the basis stays assumed and this table is the prior looking at itself. That is the honest state of it today.</div>
        {v.transferPosteriors.length ? (
          <div className="pg-table-wrap">
            <table className="data ss-diag-table">
              <thead><tr><th>Activity</th><th>Leak</th><th>rho</th><th>sigma log</th><th>Checkpoints</th><th>Basis</th></tr></thead>
              <tbody>
                {v.transferPosteriors.map((t) => (
                  <tr key={`${t.activity}:${t.leak}`}>
                    <td className="ss-diag-name">{t.activity}</td>
                    <td className="ss-diag-name">{LEAK_LABEL[t.leak] ?? t.leak}</td>
                    <td>{num(t.rhoMean, 3)}</td>
                    <td>{num(t.rhoSigmaLog, 2)}</td>
                    <td>{t.nCheckpoints}</td>
                    <td><ProvenanceBadge basis={t.basis} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="pg-empty">No checkpoint has been written yet, so there is nothing to fit.</div>}
      </div>
    </div>
  );
}

type Tab = 'scorecard' | 'model';
const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: 'scorecard', label: 'Does training transfer?' },
  { value: 'model', label: 'Session model' },
];

export default function ModelSection({ open: openProp = false }: { open?: boolean }) {
  const [open, setOpen] = useState(openProp);
  const [tab, setTab] = useState<Tab>('scorecard');
  useEffect(() => { if (openProp) setOpen(true); }, [openProp]);
  return (
    <details className="pg-details pg-model" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Does your training help your games? The method and its numbers</summary>
      {open && (
        <div className="pg-model-body">
          <Segmented value={tab} options={TABS} onChange={setTab} label="Model view" />
          {tab === 'scorecard' ? <Scorecard /> : <SessionModel />}
        </div>
      )}
    </details>
  );
}
