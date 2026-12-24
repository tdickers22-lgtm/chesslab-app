import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { RepeatItem, RepeatStage, RepeatView } from '../../../../shared/modes';
import { parseSet, setChips, setName } from '../../../../shared/puzzleSet';
import { api, errText } from '../../lib/api';
import { usePrefs } from '../../lib/settings';
import { outbox, sent, useTrainer } from '../../trainer/browser';
import TrainerView from '../../trainer/TrainerView';
import { Button, ButtonLink } from '../../ui/Button';
import { Field, Select, Switch } from '../../ui/Controls';
import EmptyState from '../../ui/EmptyState';
import { Page, usePageBar } from '../../ui/Page';
import { Row } from '../../ui/Row';
import Spinner from '../../ui/Spinner';
import { Segmented } from '../../ui/Tabs';
import { savedSets, type SavedSet } from './sets';
import './puzzles.css';

const stageName = (x: RepeatStage): string => (!x.test ? `Round ${x.round}` : x.round === 0 ? '20 new ones, before' : `20 new ones, after round ${x.round}`);
const clock = (ms: number): string => { const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s} s`; };

const where = (x: RepeatView): string => (x.now && (x.now.done || !x.now.test || x.now.round === 0) ? `${stageName(x.now)}, ${x.now.done} of ${x.now.size}` : x.rounds ? `${x.rounds} ${x.rounds === 1 ? 'round' : 'rounds'} done` : 'not started');

export default function Repeat() {
  const [q, setQ] = useSearchParams(), id = Number(q.get('set')) || null;
  return id ? <Solve key={id} id={id} leave={() => setQ({})} /> : <Choose from={q.get('from')} open={(x) => setQ({ set: String(x) })} />;
}

const MIX = '';
function Choose({ from, open }: { from: string | null; open: (id: number) => void }) {
  const [sets, setSets] = useState<RepeatView[] | null>(null), [saved, setSaved] = useState<SavedSet[]>([]);
  const [spec, setSpec] = useState(from ?? MIX), [size, setSize] = useState(100), [test, setTest] = useState(true), [busy, setBusy] = useState(false), [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    api<{ sets: RepeatView[] }>('/modes/repeat').then((r) => setSets(r.sets)).catch((e) => { setSets([]); setSaid(errText(e)); });
    savedSets().then(setSaved).catch(() => {  });
  }, []);
  const make = async () => {
    setBusy(true); setSaid(null);
    try { open((await api<{ set: RepeatView }>('/modes/repeat', { json: { spec, size, test, name: saved.find((x) => x.spec === spec)?.name } })).set.id); } catch (e) { setSaid(errText(e)); setBusy(false); }
  };
  const drop = async (x: RepeatView) => { try { setSets((await api<{ sets: RepeatView[] }>(`/modes/repeat/${x.id}`, { method: 'DELETE' })).sets); setSure(null); } catch (e) { setSaid(errText(e)); } };
  const [sure, setSure] = useState<number | null>(null);
  const kinds = [{ value: MIX, label: 'All kinds, at your level' }, ...saved.map((x) => ({ value: x.spec, label: x.name }))];
  if (spec && !kinds.some((k) => k.value === spec)) kinds.push({ value: spec, label: setName(parseSet(new URLSearchParams(spec))) });
  if (!sets) return <Page><Spinner label="Loading your sets" /></Page>;
  return (
    <Page>
      <p className="ui-prompt">The same puzzles again and again, faster every round, until you know the patterns.</p>
      {sets.length > 0 && (
        <section aria-label="Your repeat sets">
          <h2>Go on</h2>
          <ul className="pz-sets">
            {sets.map((x) => (
              <li key={x.id}>
                <Row onClick={() => open(x.id)} name={x.name} note={`${x.size} puzzles, ${where(x)}`} />
                {sure === x.id ? <Button variant="danger" size="sm" onClick={() => void drop(x)}>Remove it and its rounds</Button> : <Button variant="quiet" size="sm" onClick={() => setSure(x.id)} aria-label={`Remove ${x.name}`}>Remove</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h2>A new one</h2>
        <Field label="Which puzzles" wide><Select label="Which puzzles" value={spec} options={kinds} onChange={setSpec} /></Field>
        {spec && <p className="ui-muted">{setChips(parseSet(new URLSearchParams(spec))).map((c) => c.label).join(', ')}</p>}
        <Field label="How many"><Segmented label="How many" value={String(size)} options={['100', '200', '300'].map((v) => ({ value: v, label: v }))} onChange={(v) => setSize(Number(v))} /></Field>
        <Field label="See whether it helps" desc="Before the first round and when you ask for it: 20 new puzzles of the same kind."><Switch label="See whether it helps" on={test} onChange={setTest} /></Field>
        {said && <p className="ui-error" role="alert">{said}</p>}
        <p className="ui-row"><Button onClick={() => void make()} disabled={busy}>{busy ? 'Choosing the puzzles' : 'Start'}</Button><ButtonLink variant="plain" to="/puzzles/build">Build a set</ButtonLink></p>
        <p className="ui-muted">It counts for no rating.</p>
      </section>
    </Page>
  );
}

function Rounds({ set }: { set: RepeatView }) {
  const done = set.stages.filter((x) => x.done > 0);
  if (!done.length) return null;
  return (
    <div className="ui-scroll"><table className="data">
      <thead><tr><th>What</th><th className="num">Right</th><th className="num">Time</th><th className="num">Per puzzle</th></tr></thead>
      <tbody>{done.map((x) => <tr key={`${x.round}.${x.test}`}><td>{stageName(x)}{x.done < x.size ? ', so far' : ''}</td><td className="num">{x.right} of {x.done}</td><td className="num">{clock(x.ms)}</td><td className="num">{(x.ms / 1000 / x.done).toFixed(1)} s</td></tr>)}</tbody>
    </table></div>
  );
}

function Solve({ id, leave }: { id: number; leave: () => void }) {
  const his = usePrefs();
  const [set, setSet] = useState<RepeatView | null>(null), [items, setItems] = useState<RepeatItem[] | null>(null), [i, setI] = useState(0), [error, setError] = useState<string | null>(null);
  const stage = useRef<{ round: number; test: boolean } | null>(null), run = useRef(0);
  const [t, s] = useTrainer((task, a) => {
    const at = stage.current;
    if (at) outbox.send('/modes/repeat/answer', { set: id, round: at.round, test: at.test, puzzleId: task.puzzleId, ok: a.ok, timeMs: a.timeMs, ts: Date.now() }, { ok: (r: { set: RepeatView }) => setSet(r.set) });
  });
  const start = useCallback((round: number, test: boolean) => {
    const me = ++run.current;
    t.clear(); setItems(null); setI(0); setError(null);
    void sent().then(() => api<{ items: RepeatItem[]; set: RepeatView }>(`/modes/repeat/${id}/items?round=${round}${test ? '&test=1' : ''}`)).then((r) => {
      if (me !== run.current) return;
      stage.current = { round, test }; setSet(r.set); setItems(r.items);
      if (test && !r.items.length) setError('There are no 20 new puzzles of this kind left.');
    }).catch((e) => { if (me === run.current) setError(errText(e)); });
  }, [id, t]);
  const look = useCallback(() => {
    const me = ++run.current;
    t.clear(); setItems([]); setI(0); setError(null); stage.current = null;
    void sent().then(() => api<{ set: RepeatView }>(`/modes/repeat/${id}`)).then((r) => { if (me === run.current) setSet(r.set); }).catch((e) => { if (me === run.current) setError(errText(e)); });
  }, [id, t]);
  useEffect(() => { look(); return () => { run.current++; }; }, [look]);
  const item = items?.[i] ?? null;
  useEffect(() => { if (item) t.load({ key: `${item.id}.${run.current}`, puzzleId: item.id, fen: item.fen, setup: item.moves[0], line: item.moves.slice(1), lineIsAll: true }); }, [item, t]);
  const now = item ? set?.stages.find((x) => x.round === stage.current?.round && x.test === stage.current?.test) ?? null : null;
  usePageBar(set?.name ?? null, now ? `${stageName(now)}, ${now.size - (items!.length - i) + 1} of ${now.size}` : null);
  const next = () => { if (items && i + 1 < items.length) setI(i + 1); else look(); };

  if (error) return <Page><EmptyState title="This set could not be opened" body={error} action={<span className="ui-row"><Button onClick={look}>Try again</Button><Button variant="plain" onClick={leave}>Your sets</Button></span>} /></Page>;
  if (!set || !items) return <Page><Spinner label="Loading the set" /></Page>;
  if (!item) {
    const o = set.now, first = !o && set.rounds === 0, go = o ?? { round: set.rounds + 1, test: false };
    return (
      <Page>
        <p className="ui-prompt">{o ? (o.done ? `${stageName(o)}: ${o.size - o.done} left.` : o.test && o.round === 0 ? 'First 20 new puzzles of the same kind, to compare with later.' : `${stageName(o)} is next.`) : first ? `${set.size} puzzles. They stay the same in every round.` : `Round ${set.rounds} is done.`}</p>
        <Rounds set={set} />
        <p className="ui-row">
          <Button onClick={() => start(go.round, go.test)}>{o ? (o.done ? 'Go on' : 'Start') : `Start round ${set.rounds + 1}`}</Button>
          {o?.test && o.round > 0 && <Button variant="plain" onClick={() => start(set.rounds + 1, false)}>Start round {set.rounds + 1}</Button>}
          {set.canTest && <Button variant="plain" onClick={() => start(set.rounds, true)}>Try 20 new ones</Button>}
          <Button variant="quiet" onClick={leave}>Your sets</Button>
        </p>
      </Page>
    );
  }
  return (
    <TrainerView t={t} s={s} onNext={next} autoNext={his['puzzles.next']} prompt="Find the best move."
      more={s.phase !== 'replied' && <Button variant="quiet" onClick={look}>Stop</Button>}
      head={his['puzzles.showRating'] && s.result === null && <span className="ui-muted">Rated {item.rating}</span>}
      outcome={<div className="pz-outcome"><p className="ui-muted">Puzzle {item.rating}. It counts for this round only.</p></div>}
      foot={now && <p className="kv"><span>{stageName(now)}</span><span><b>{now.right}</b> of {now.done} right</span>{now.done > 0 && <span><b>{(now.ms / 1000 / now.done).toFixed(1)}</b> s each</span>}</p>} />
  );
}
