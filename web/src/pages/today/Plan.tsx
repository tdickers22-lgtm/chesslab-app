import { useState } from 'react';
import { errText } from '../../lib/api';
import { setPlan, type PlanMinutes, type PlanView, type TodayPayload } from '../../lib/todayApi';
import { Button, ButtonLink } from '../../ui/Button';
import { MoveMark } from '../../ui/MoveMark';
import { Row, Rows } from '../../ui/Row';

const MINUTES: readonly PlanMinutes[] = [15, 30, 60];

export default function Plan({ plan, onChange }: { plan: PlanView | null; onChange: (d: TodayPayload) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (m: PlanMinutes | null) => {
    setBusy(true); setError(null);
    setPlan(m).then(onChange).catch((e) => setError(errText(e))).finally(() => setBusy(false));
  };
  const wrong = error && <p className="ui-error" role="alert">{error}</p>;

  if (!plan) {
    return (
      <section aria-labelledby="today-plan">
        <h2 id="today-plan">Plan</h2>
        <p>Your last games, what is due, endgames and puzzles in the time you have.</p>
        <div className="ui-row">
          {MINUTES.map((m) => <Button key={m} variant="plain" disabled={busy} onClick={() => set(m)}>{m} min</Button>)}
        </div>
        {wrong}
      </section>
    );
  }
  const { rows, next, summary } = plan;
  return (
    <section aria-labelledby="today-plan">
      <h2 id="today-plan">{summary ? 'Your plan is done' : `Your ${plan.minutes} minutes`}</h2>
      {summary
        ? summary.map((s) => <p key={s}>{s}</p>)
        : <Rows>
          {rows.map((r) => (
            <Row key={r.kind} to={r.to} name={r.title} note={r.detail}
              count={r.finished ? <span className="tn-done"><MoveMark name="right" title="done" />done</span> : r.done > 0 ? `${r.done} of ${r.goal}` : undefined} />
          ))}
        </Rows>}
      <div className="ui-row tn-plan">
        {next && <ButtonLink to={next.to} variant="plain">{rows.some((r) => r.done > 0) ? 'Go on' : 'Start'}: {next.title}</ButtonLink>}
        <Button variant={summary ? 'plain' : 'quiet'} disabled={busy} onClick={() => set(null)}>{summary ? 'Another plan' : 'Stop this plan'}</Button>
      </div>
      {wrong}
    </section>
  );
}
