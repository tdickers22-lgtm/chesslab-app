import { useEffect, useState } from 'react';
import { creditLine, type OpenSource } from '../../../../shared/provenance';
import { creditLabel, type StepAside, type StepCredit as Credit } from '../../lib/lessonSteps';
import { currentPlayer } from '../../lib/player';
import { Button } from '../../ui/Button';
import Markdown from './Markdown';

const CHANGE_WORDS: Record<string, string> = { 'mediawiki-render-v1': 'formatting cleaned', dedash: 'dash punctuation normalised' };

function SourceDetail({ source }: { source: OpenSource }) {
  return (
    <p>
      <a href={source.url} target="_blank" rel="noreferrer">{creditLine(source)}</a>
      {source.licence.includes('BY-SA') && <> <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">Licence terms</a>.</>}
      {source.normalisations?.length ? ` Changes: ${source.normalisations.map((n) => CHANGE_WORDS[n] ?? 'declared source edits').join(', ')}.` : ''}
      {' '}Split into short steps, words unchanged.
    </p>
  );
}

type Open = 'source' | 'evidence' | 'engine' | null;

export default function StepCredit({ credit, asides }: { credit: Credit | null; asides: StepAside[] }) {
  const [open, setOpen] = useState<Open>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const evidence = asides.filter((a): a is Extract<StepAside, { kind: 'evidence' }> => a.kind === 'evidence');
  const engine = asides.flatMap((a) => (a.kind === 'engine' ? a.notes : []));
  if (!credit && !evidence.length && !engine.length) return null;
  const label = credit ? creditLabel(credit, !!currentPlayer()?.app) : '';
  const toggle = (k: Exclude<Open, null>) => setOpen(open === k ? null : k);
  const short = !credit ? null
    : credit.kind === 'open' && credit.source
      ? <>{label}: <a href={credit.source.url} target="_blank" rel="noreferrer">{credit.source.author}</a>, {credit.source.licence}</>
      : label;
  return (
    <div className="ls-credit-wrap">
      {open && (
        <div className="ls-pop" role="dialog" aria-label={open === 'source' ? 'About this passage' : open === 'evidence' ? 'How this connects to your games' : 'Engine check'}>
          {open === 'source' && credit && (credit.kind === 'open' && credit.source
            ? <SourceDetail source={credit.source} />
            : <p>{label}.{credit.kind === 'model' && credit.origin === 'new' ? ' Every chess claim in it was proved against the lesson\'s facts before it shipped.' : ''}</p>)}
          {open === 'evidence' && evidence.map((e) => <Markdown key={e.blockId} md={e.md} />)}
          {open === 'engine' && engine.map((n, i) => (
            <p key={i} className="lesson-engine-note">
              <strong>The book says:</strong> {n.bookClaim}<br />
              <strong>The engine:</strong> {n.verdict === 'unchecked' ? 'This claim has not been checked.' : n.source === 'tablebase' ? `Tablebase result ${n.wdl}.` : `${n.cp === undefined ? 'Result unavailable' : (n.cp / 100).toFixed(2) + ' pawns'}.`} {n.bestSan}
            </p>
          ))}
          <Button variant="plain" size="sm" className="ls-pop-close" onClick={() => setOpen(null)}>Close</Button>
        </div>
      )}
      <div className="ls-credit" data-testid="source-line" data-provenance={credit?.kind ?? 'none'}>
        {short && <span className="ls-credit-text">{short}</span>}
        {credit && (
          <button type="button" className="ls-info" aria-expanded={open === 'source'} onClick={() => toggle('source')}
            aria-label={credit.kind === 'open' ? 'Source and attribution' : 'About this passage'} title={credit.kind === 'open' ? 'Source and attribution' : 'About this passage'}>i</button>
        )}
        {evidence.length > 0 && <button type="button" className="ls-chip" aria-expanded={open === 'evidence'} onClick={() => toggle('evidence')}>Your games</button>}
        {engine.length > 0 && <button type="button" className="ls-chip" aria-expanded={open === 'engine'} onClick={() => toggle('engine')}>Engine check</button>}
      </div>
    </div>
  );
}
