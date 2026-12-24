import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import '../../ui/ui.css';
import './session.css';

export type Provenance = 'measured' | 'inferred' | 'assumed';
export type DataTier = 'measured' | 'thin' | 'assumed';

export type BlockStatus = 'done' | 'partial' | 'skipped' | 'abandoned' | 'dropped' | 'unreached';

export const STATUS_LABEL: Record<BlockStatus, string> = {
  done: 'done',
  partial: 'partial',
  skipped: 'skipped',
  abandoned: 'left early',
  dropped: 'dropped, you were out of time',
  unreached: 'not reached',
};

export interface SessionBlock {
  id: string;
  pos: number;
  kind: string;
  title: string;
  leak: string | null;
  minutes: number;
  units: { n: number; unit: string } | null;
  target: Record<string, unknown>;
  deepLink: string;
  reason: string;
  provenance: Provenance;
  targetP: number | null;
  explore: boolean;
  droppable: boolean;

}
export interface Protocol {
  id: string; title: string; rule: string; provenance: Provenance; retireWhen: string;
}
export interface Assumption {
  param: string; value: number | string; basis: Provenance; n?: number;
  loadBearing?: boolean; note: string;

  interval?: { lo: number; hi: number };
}
export interface RejectedCandidate {
  id: string; kind: string; title: string;

  mv0: number;
  reason: 'below-floor' | 'outbid' | 'no-budget' | 'conditional-dropped' | string;
}
export interface SessionPlan {
  id?: string;
  date?: string;
  arm?: string;
  startedTs?: number;
  minutes: number;
  blocks: SessionBlock[];
  unallocatedMinutes: number;
  unallocatedNote: string | null;
  protocols: Protocol[];
  oneRule: { leak: string; text: string };
  relativeValue: Array<{ blockId: string; share: number }>;
  assumptions: Assumption[];
  rejected?: RejectedCandidate[];
  dataTier: DataTier;

  dataTierNote: string | null;
  windowGames: number;
  untaggedShare: number;
  planHash: string;
  counterfactual: { label: string; scale: number; blocks: SessionBlock[] };

  srsNote?: string;
  layoffDays?: number;
}

export const TRANSFER_LINE =
  'Whether this training raises your rating has not been measured for you yet. '
  + 'It takes months of regular sessions and rated games before the data can say.';

export const LEAK_LABEL: Record<string, string> = {
  CONVERT: 'converting won positions',
  DEFENSE: "letting your opponent's tactics land",
  DEFENSE_EG: 'tactics allowed in rook endgames',
  ENDGAME_ROOK: 'rook endgames',
  ATTACK: 'missing your own tactics',
  OPENING: 'openings',
  POSITIONAL: 'mistakes with no tactical motif',
};

const CHIPS = [10, 20, 30, 45, 60, 90, 120];
const MIN_MINUTES = 10;
const MAX_MINUTES = 300;

export function clampMinutes(n: number): number {
  return Math.max(MIN_MINUTES, Math.min(MAX_MINUTES, Math.round(n)));
}

export function isExternal(link: string): boolean {
  return /^https?:\/\//.test(link);
}

export function errText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const [, status, body] = /^(\d{3}): ([\s\S]*)$/.exec(raw) ?? [];
  let text = body ?? raw;
  try {
    const parsed = JSON.parse(text) as { error?: string };
    if (parsed?.error) text = parsed.error;
  } catch {  }
  return status === '503'
    ? `${text}. Restart the server once and this page works.`
    : text;
}

export function unitsLabel(b: Pick<SessionBlock, 'units'>): string | null {
  if (!b.units || !Number.isFinite(b.units.n)) return null;
  return `${b.units.n} ${b.units.unit}`;
}

export function fmtMv(n: number): string {
  return Number.isFinite(n) ? n.toFixed(5) : 'n/a';
}

function fmtBound(n: number): string {
  if (!Number.isFinite(n)) return 'n/a';
  const abs = Math.abs(n);
  if (abs >= 100) return Math.round(n).toLocaleString();
  if (abs >= 10) return n.toFixed(1);
  if (abs >= 1) return n.toFixed(2);
  return n.toFixed(4);
}

export function AssumptionValue({ a }: { a: Assumption }) {
  const shown = typeof a.value === 'number'
    ? (Math.abs(a.value) >= 100 ? a.value.toFixed(0) : a.value.toFixed(4))
    : a.value;
  if (!a.interval) return <>{shown}</>;
  const band = typeof a.value === 'number'
    ? `${fmtBound(a.value * a.interval.lo)} to ${fmtBound(a.value * a.interval.hi)}`
    : `×${fmtBound(a.interval.hi)} / ÷${fmtBound(1 / a.interval.lo)}`;
  return (
    <>
      {shown}
      <em className="ss-interval" title="the 90% band this parameter's own prior implies"> ({band}, 90%)</em>
    </>
  );
}

export function floorRelation(mv0: number, floor: number | null): string {
  if (floor == null || !(floor > 0) || !Number.isFinite(mv0)) return '';
  const ratio = mv0 / floor;
  if (ratio >= 1) return `${ratio.toFixed(2)} times the floor of ${fmtMv(floor)}`;
  if (ratio >= 0.5) return `${Math.round((1 - ratio) * 100)}% under the floor of ${fmtMv(floor)}`;
  return `${(1 / Math.max(ratio, 1e-9)).toFixed(1)} times under the floor of ${fmtMv(floor)}`;
}

export function curriculumStanding(
  study: { mv0: number } | null | undefined,
  floor: number | null,
): string {
  const floorTxt = floor == null ? 'the floor' : `the floor of ${fmtMv(floor)}`;
  if (!study || !Number.isFinite(study.mv0)) {
    return `No course lesson is servable right now, so the curriculum has no score to set against ${floorTxt}. `
      + 'Nothing under it is ever scheduled.';
  }
  const rel = floorRelation(study.mv0, floor);
  const score = `The next lesson segment scores ${fmtMv(study.mv0)} Elo a minute${rel ? `, ${rel}` : ''}.`;
  if (floor != null && study.mv0 < floor) {
    return `The courses currently sit under the floor and are not earning session minutes. ${score} `
      + 'An arm under the floor is never scheduled, and nothing is reweighted to rescue it.';
  }
  return `${score} It clears the bar, so whether it earns minutes on a given day is decided by the arms that outbid it `
    + 'at that budget, not by the floor.';
}

export function ProvenanceBadge({ basis }: { basis: Provenance }) {
  const title = basis === 'measured'
    ? 'measured from your own games or attempts'
    : basis === 'inferred'
      ? 'derived from a measured quantity, not measured directly'
      : 'a prior. Nothing in the database supports this number yet';
  return <span className={`ss-prov ss-prov-${basis}`} title={title}>{basis}</span>;
}

export function BlockLink({ block, label, className }: { block: SessionBlock; label: string; className?: string }) {
  const cls = className ?? 'ui-btn primary sm';
  return isExternal(block.deepLink)
    ? <a className={cls} href={block.deepLink} target="_blank" rel="noreferrer">{label} {'↗'}</a>
    : <Link className={cls} to={block.deepLink}>{label} {'→'}</Link>;
}

function PreviewRow({ block, index }: { block: SessionBlock; index: number }) {
  const units = unitsLabel(block);
  return (
    <div className={`ss-row${block.droppable ? ' is-droppable' : ''}`}>
      <div className="ss-row-min">
        <b>{block.minutes}</b>
        <em>min</em>
      </div>
      <div className="ss-row-body">
        <div className="ss-row-top">
          <span className="ss-row-n">{index + 1}</span>
          <span className="ss-row-title">{block.title}</span>
          {units && <span className="ss-units">{units}</span>}
          {block.droppable && <span className="ss-flag">optional</span>}
        </div>
        <div className="ss-reason">{block.reason}</div>
      </div>
      <div className="ss-row-go">
        <BlockLink block={block} label="Open" className="ui-btn secondary sm" />
      </div>
    </div>
  );
}

export default function SessionChooser({ onStarted, label = 'Or plan a session' }: {
  onStarted: (sessionId: string) => void;
  label?: string;
}) {

  const [minutes, setMinutes] = useState<number | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [plan, setPlan] = useState<SessionPlan | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [startErr, setStartErr] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (minutes === null) return;
    const mine = ++seq.current;
    const ctl = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      api<SessionPlan>(`/session/preview?minutes=${minutes}`, { signal: ctl.signal })
        .then((p) => { if (seq.current === mine) { setPlan(p); setErr(null); } })
        .catch((e: unknown) => {
          if (seq.current !== mine) return;
          if (e instanceof DOMException && e.name === 'AbortError') return;
          setErr(errText(e));
        })
        .finally(() => { if (seq.current === mine) setLoading(false); });
    }, 120);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [minutes]);

  function pick(c: number) {
    setDraft(null);
    setStartErr(null);
    setMinutes((m) => (m === c ? null : c));
  }

  function start() {
    if (minutes === null) return;
    setStarting(true);
    setStartErr(null);
    api<SessionPlan>('/session', { json: { minutes } })
      .then((created) => { if (created.id) onStarted(created.id); })
      .catch((e: unknown) => {

        const raw = e instanceof Error ? e.message : String(e);
        if (/^409/.test(raw)) onStarted('');
        else setStartErr(errText(e));
      })
      .finally(() => setStarting(false));
  }

  const shown = minutes !== null ? plan : null;

  return (
    <section className="ss-chooser" aria-label="Plan a session">
      <div className="ss-chooser-row">
        <span className="ss-ask-h">{label}</span>
        <div className="ss-chips" role="group" aria-label="Session length in minutes">
          {CHIPS.map((c) => (
            <button
              key={c}
              type="button"
              className={`ss-chip${minutes === c ? ' on' : ''}`}
              aria-pressed={minutes === c}
              onClick={() => pick(c)}
            >
              {c}
            </button>
          ))}
          <span className="ss-chips-unit">min</span>
        </div>
      </div>

      {minutes !== null && (
        <div className="ss-preview">
          {err && !shown && <div className="ss-err">Could not build a plan. ({err})</div>}
          {!shown && loading && <div className="ss-skeleton" />}

          {shown && (
            <>
              <div className="ss-head">
                <div>
                  <span className="ss-head-main">Your {shown.minutes} minute plan</span>
                  <span className="ss-head-sub">
                    {shown.dataTierNote ?? `Built from your last ${shown.windowGames} analysed games.`}
                  </span>
                </div>
                <span className="ss-stepper">
                  <button type="button" className="ss-step" onClick={() => { setDraft(null); setMinutes((m) => clampMinutes((m ?? 20) - 5)); }} aria-label="five minutes less">-</button>
                  <input
                    className="ss-custom"
                    type="number"
                    min={MIN_MINUTES}
                    max={MAX_MINUTES}
                    step={5}
                    value={draft ?? String(minutes)}
                    aria-label="minutes"
                    onChange={(e) => {
                      setDraft(e.target.value);
                      const n = Number(e.target.value);
                      if (Number.isFinite(n) && n >= MIN_MINUTES && n <= MAX_MINUTES) setMinutes(Math.round(n));
                    }}
                    onBlur={(e) => {
                      const n = Number(e.target.value);
                      setMinutes(Number.isFinite(n) && e.target.value !== '' ? clampMinutes(n) : minutes);
                      setDraft(null);
                    }}
                  />
                  <button type="button" className="ss-step" onClick={() => { setDraft(null); setMinutes((m) => clampMinutes((m ?? 20) + 5)); }} aria-label="five minutes more">+</button>
                  <em>min</em>
                </span>
              </div>

              <div className={`ss-plan${loading ? ' is-stale' : ''}`}>
                {shown.blocks.length === 0 && (
                  <div className="ss-empty">Nothing has a target ready right now. Play a rated game instead.</div>
                )}
                {shown.blocks.map((b, i) => <PreviewRow key={b.id} block={b} index={i} />)}
                {shown.unallocatedMinutes > 0 && shown.unallocatedNote && (
                  <div className="ss-left">{shown.unallocatedNote}</div>
                )}
              </div>

              <div className="ss-start-row">
                <button type="button" className="ui-btn primary" onClick={start} disabled={starting || shown.blocks.length === 0}>
                  {starting ? 'Starting...' : `Start session (${shown.minutes} min)`}
                </button>
                <span className="ss-start-note">
                  Starting fixes this plan and times each block, so the planner learns what you actually do.
                </span>
              </div>
              {startErr && <div className="ss-err">Could not start. ({startErr})</div>}

              {(shown.oneRule?.text || shown.protocols.length > 0) && (
                <div className="ss-protocols">
                  {shown.oneRule?.text && (
                    <span className="ss-protocol"><b>In your games today</b> {shown.oneRule.text}</span>
                  )}
                  {shown.protocols.map((p) => (
                    <span className="ss-protocol" key={p.id}><b>{p.title}</b> {p.rule}</span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
