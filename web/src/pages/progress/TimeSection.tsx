import { errText } from '../../lib/api';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Board from '../../components/Board';
import {
  cachedGet, fmtClock, fmtPct, rateRatio, rateZ, sumRates,
  type BucketStat, type ClockSummary, type SnapBlunder,
} from '../../lib/progressApi';
import Spinner from '../../ui/Spinner';

function blunderArrows(s: SnapBlunder) {
  const shapes = [{ orig: s.movePlayed.slice(0, 2), dest: s.movePlayed.slice(2, 4), brush: 'red' }];
  if (s.bestMove) shapes.push({ orig: s.bestMove.slice(0, 2), dest: s.bestMove.slice(2, 4), brush: 'green' });
  return shapes;
}

const dedashLabel = (label: string) => label.replace(/\s*[–—-]\s*/g, ' to ').replace(/(\d)s$/, '$1 s');

function BarChart({ rows, snapLabels }: { rows: BucketStat[]; snapLabels: Set<string> }) {
  const shown = rows.filter((r) => r.moves > 0);
  const max = Math.max(...shown.map((r) => r.rate ?? 0), 0.1);
  return (
    <div className="pg-bars">
      {shown.map((r) => (
        <div className="pg-bar-row tu" key={r.label}>
          <span className="pg-bar-label num">{dedashLabel(r.label)}</span>
          <span className="pg-bar-track tall">
            <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="pg-bar-svg" aria-hidden="true">
              <rect x="0" y="0" width={Math.max(1.5, ((r.rate ?? 0) / max) * 100)} height="10" className={snapLabels.has(r.label) ? 'pg-bar-fill' : 'pg-bar-fill bad'} />
            </svg>
          </span>
          <span className="pg-bar-v">{fmtPct(r.rate)} <span className="pg-hint">of {r.moves.toLocaleString()} moves</span></span>
        </div>
      ))}
    </div>
  );
}

export default function TimeSection() {
  const [data, setData] = useState<ClockSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let dead = false;
    cachedGet<ClockSummary>('/clock/summary').then((d) => { if (!dead) setData(d); }).catch((e) => { if (!dead) setErr(errText(e)); });
    return () => { dead = true; };
  }, []);

  if (err) return <p className="pg-err">Could not read your clocks: {err}</p>;
  if (!data) return <Spinner label="Reading your clocks" />;
  if (data.withClocks === 0) return <div className="pg-empty">No rapid or blitz games with clock data yet. They arrive with the next sync.</div>;

  const snap = data.byClass.find((c) => c.cls === 'snap');
  const normal = data.byClass.find((c) => c.cls === 'normal');
  const long = data.byClass.find((c) => c.cls === 'long');
  const ttIn = data.timeTrouble.in, ttOut = data.timeTrouble.out;
  const ttRatio = rateRatio(ttIn, ttOut);
  const ttZ = rateZ(ttIn, ttOut);
  const snapVsNormal = snap && normal ? rateRatio(snap, normal) : null;
  const slower = normal && long ? sumRates(normal, long) : null;
  const snapZ = snap && slower ? rateZ(snap, slower) : null;
  const longZ = long && normal ? rateZ(long, normal) : null;
  const totalGames = data.byTimeClass.reduce((s, t) => s + t.games, 0);
  const totalFlagged = data.byTimeClass.reduce((s, t) => s + t.flagged, 0);
  const hasRates = data.analyzed > 0 && data.totalBlunders > 0;

  const snapLabels = new Set(data.histogram.slice(0, 2).map((b) => b.label));

  return (
    <>
      <p className="pg-lede">
        {hasRates && snap && slower && snapZ !== null ? (
          snapZ <= -2 ? <>Your fast moves are your safest: <b className="pg-text-good">{fmtPct(snap.rate)}</b> of moves under {data.snapMaxS} s were blunders, against {fmtPct(slower.rate)} of your slower moves.</>
            : snapZ >= 2 ? <>Your fast moves cost you: <b className="pg-text-danger">{fmtPct(snap.rate)}</b> of moves under {data.snapMaxS} s were blunders, against {fmtPct(slower.rate)} of your slower moves.</>
              : <>Your fast moves blunder about as often as your slower ones: {fmtPct(snap.rate)} of moves under {data.snapMaxS} s, against {fmtPct(slower.rate)}.</>
        ) : <>Your clock habits, measured.</>}
        {' '}<span className="pg-hint">
          From your last {data.scanned} rapid and blitz games with clocks{data.analyzed > 0 ? `, ${data.analyzed} of them checked by the engine` : ''}.
          {' '}Snap is under {data.snapMaxS} s, a long think {data.longMinS} s or more.
          {hasRates ? ' Long thinks come in harder positions, so these rates show where blunders happen, not what causes them.' : ''}
        </span>
      </p>

      {hasRates && snap && normal && long && (
        <div className="pg-tiles">
          <div className="pg-tile">
            <div className="pg-tile-v">{fmtPct(snap.share)}</div>
            <div className="pg-tile-l">Moves played in under {data.snapMaxS} s</div>
            <div className="pg-hint">{snap.moves.toLocaleString()} snap moves, blunder rate {fmtPct(snap.rate)}{snapVsNormal !== null ? ` (${snapVsNormal} times your normal rate)` : ''}.</div>
          </div>
          <div className="pg-tile">
            <div className={`pg-tile-v${longZ !== null && longZ >= 2 ? ' pg-text-danger' : ''}`}>{fmtPct(long.rate)}</div>
            <div className="pg-tile-l">Blunder rate on long thinks</div>
            <div className="pg-hint">{long.moves.toLocaleString()} thinks of {data.longMinS} s or more, against {fmtPct(normal.rate)} on normal moves.</div>
          </div>
          <div className="pg-tile">
            <div className={`pg-tile-v${ttZ !== null && ttZ >= 2 ? ' pg-text-danger' : ''}`}>{ttRatio !== null ? `${ttRatio}x` : 'n/a'}</div>
            <div className="pg-tile-l">Time trouble multiplier</div>
            <div className="pg-hint">{fmtPct(ttIn.rate)} blunder rate in time trouble, {fmtPct(ttOut.rate)} outside it.</div>
          </div>
          <div className="pg-tile">
            <div className={`pg-tile-v${totalGames > 0 && totalFlagged / totalGames > 0.08 ? ' pg-text-danger' : ''}`}>{totalGames > 0 ? `${Math.round((totalFlagged / totalGames) * 1000) / 10}%` : 'n/a'}</div>
            <div className="pg-tile-l">Games lost on time</div>
            <div className="pg-hint">{totalFlagged} of {totalGames} games.</div>
          </div>
        </div>
      )}

      <div className="pg-block">
        <h3 className="pg-block-title">Blunder rate by think time</h3>
        <div className="pg-hint">Share of your moves that were blunders, grouped by how long you thought. The light bars are the fast moves.</div>
        {hasRates ? <BarChart rows={data.histogram} snapLabels={snapLabels} />
          : <div className="pg-empty">Blunder rates need engine analysed games.</div>}
      </div>

      <div className="pg-block">
        <h3 className="pg-block-title">Time trouble</h3>
        <div className="pg-hint">A move counts as time trouble when your clock was under 30 s or 8% of the starting time, whichever is more.</div>
        {hasRates && (ttIn.moves > 0 || ttOut.moves > 0) ? (
          <>
            <BarChart
              rows={[
                { label: 'in trouble', moves: ttIn.moves, blunders: ttIn.blunders, rate: ttIn.rate },
                { label: 'outside', moves: ttOut.moves, blunders: ttOut.blunders, rate: ttOut.rate },
              ]}
              snapLabels={new Set()}
            />
            <p className="pg-note">
              {ttRatio !== null && ttZ !== null && ttZ >= 2
                ? <>You blunder <b className="pg-text-danger">{ttRatio} times as often</b> once the clock is low. Bank time earlier so the critical moments do not arrive with seconds left.</>
                : ttZ !== null && ttZ <= -2
                  ? <>You blunder <b className="pg-text-good">less often in time trouble</b> ({fmtPct(ttIn.rate)}) than outside it ({fmtPct(ttOut.rate)}).</>
                  : ttZ !== null
                    ? <>Your blunder rates in time trouble ({fmtPct(ttIn.rate)}) and outside it ({fmtPct(ttOut.rate)}) are close enough that the difference could be chance.</>
                    : <>Not enough time trouble moves measured yet.</>}
            </p>
          </>
        ) : <div className="pg-empty">Time trouble rates need engine analysed games.</div>}
      </div>

      <div className="pg-block">
        <h3 className="pg-block-title">Clock health by format</h3>
        <div className="pg-hint">Average clock left after your 20th and 30th moves, and how often you flag.</div>
        <div className="pg-table-wrap">
          <table className="data pg-table">
            <thead>
              <tr><th>Format</th><th>Games</th><th>After move 20</th><th>After move 30</th><th>Lost on time</th></tr>
            </thead>
            <tbody>
              {data.byTimeClass.map((t) => (
                <tr key={t.timeClass}>
                  <td className="pg-cap">{t.timeClass}</td>
                  <td>{t.games}</td>
                  <td className="mono">{fmtClock(t.avgRemain20)}{t.n20 > 0 && <span className="pg-hint"> ({t.n20} games)</span>}</td>
                  <td className="mono">{fmtClock(t.avgRemain30)}{t.n30 > 0 && <span className="pg-hint"> ({t.n30} games)</span>}</td>
                  <td>{fmtPct(t.flagRate)} <span className="pg-hint">({t.flagged})</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="pg-block">
        <h3 className="pg-block-title">Your costliest snap blunders</h3>
        <div className="pg-hint">Played in under {data.snapMaxS} s with at least {data.galleryMinClockS} s on your clock, outside time trouble, ranked by the win chance the move gave away. Red is what you played, green what was there.</div>
        {data.snapBlunders.length === 0 ? (
          <div className="pg-empty">No snap blunders with {data.galleryMinClockS} s or more on your clock in your analysed games.</div>
        ) : (
          <div className="pg-snaps">
            {data.snapBlunders.map((s) => (
              <div className="pg-snap" key={`${s.gameId}-${s.ply}`}>
                <div className="pg-snap-board">
                  <Board fen={s.fen} orientation={s.color} coordinates={false} shapes={blunderArrows(s)} />
                </div>
                <div className="pg-snap-info">
                  <div className="pg-snap-head">
                    <span className="pg-hint">Move {s.moveNo}</span>
                    <span className="pg-snap-think">{s.think.toFixed(1)} s think</span>
                    <span className="tag bad">{s.mate === 'allowed' ? 'allowed mate' : s.mate === 'missed' ? 'missed mate' : `win chance ${s.winBefore}% to ${s.winAfter}%`}</span>
                  </div>
                  <div className="pg-snap-moves mono">
                    <span className="pg-text-danger">{s.moveSan ?? s.movePlayed}</span>
                    <span className="pg-hint">best was</span>
                    <span className="pg-text-good">{s.bestSan ?? s.bestMove ?? '?'}</span>
                  </div>
                  <div className="pg-hint">
                    {fmtClock(s.clockBefore)} on your clock, {s.timeClass}{s.opponent ? `, against ${s.opponent}` : ''}{s.playedOn ? `, ${s.playedOn}` : ''}
                  </div>
                  <div className="pg-snap-links">
                    <Link to={`/games/${s.gameId}`}>Review the game</Link>
                    {s.url && <a href={s.url} target="_blank" rel="noreferrer">On chess.com</a>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
