import { useState, type ReactNode } from 'react';
import { TOPICS, type Topic } from './catalogue';
import { guideFor, MODERN, type GUIDE } from './readingPlan';
import './guide.css';

type Props = {
  topic: Topic;
  onTopic(next: Topic): void;
  offline?: boolean;
  actions(step: typeof GUIDE[number]): ReactNode;
};

export function Guide({ topic, onTopic, actions, offline }: Props) {
  const [position, setPosition] = useState(0);
  const steps = guideFor(topic);
  const current = steps[position] ?? steps[0];
  return <div className="reading-guide">
    <div className="reading-topics" role="group" aria-label="Book topics">
      {TOPICS.map(t => <button key={t} type="button" aria-label={t === 'All' ? 'All books' : 'Books on ' + t}
        aria-pressed={topic === t} onClick={() => { onTopic(t); setPosition(0); }}>{t}</button>)}
    </div>
    <section className="reading-plan">
      <div>
        <label>Reading order, {steps.indexOf(current)+1} of {steps.length}
          <select value={steps.indexOf(current)} onChange={event => setPosition(Number(event.target.value))} aria-label="Study task">
            {steps.map((s, i) => <option value={i} key={s.title}>{i+1}. {s.title}</option>)}
          </select>
        </label>
        <p className="reading-source">{current.book.title}, {current.chapter.title}</p>
        <p>{current.prompt}</p>
      </div>
      <div className="reading-actions">{actions(current)}</div>
    </section>
    <details className="reading-note">
      <summary>How to use the scans</summary>
      <p>Use the older openings for ideas. Verify exact moves in current analysis. In rapid, work out a plan for both sides. For blitz, repeat the position tomorrow and name the break in 15 seconds.</p>
      <p>Descriptive notation counts ranks from the moving side. P-K4 means e4 for White and ...e5 for Black. Kt or N is a knight. Kt-KB3 means Nf3 or ...Nf6. Q, K, B and R stand for queen, king, bishop and rook.</p>
    </details>
    <details className="reading-note reading-modern">
      <summary>Modern books to get separately</summary>
      <p>These editions are sold separately.{offline ? ' Save the titles for your next library or bookshop visit.' : ' Publisher excerpts are online samples.'}</p>
      {MODERN.map(m => <div key={m.title}>
        <strong>{m.title}</strong>
        <p>{m.author}</p>
        <p>{m.why}</p>
        {!offline && <div className="reading-links">
          {m.url && <a href={m.url} target="_blank" rel="noreferrer">Publisher</a>}
          <a href={m.excerpt} target="_blank" rel="noreferrer">Sample (PDF)</a>
        </div>}
      </div>)}
    </details>
  </div>;
}
