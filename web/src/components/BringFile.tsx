import { useRef, useState } from 'react';
import { bringFile, openAnew } from '../lib/bring';
import { errText } from '../lib/api';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';

export default function BringFile({ label, fresh = false }: { label: string; fresh?: boolean }) {
  const pick = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<'ask' | 'busy' | 'later'>('ask');
  const [error, setError] = useState('');
  const close = () => { if (state !== 'busy') { setFile(null); setState('ask'); setError(''); } };
  const open = async (f: File) => {
    setState('busy'); setError('');
    try { const r = await bringFile(f); if (r.restarts) await openAnew(); else setState('later'); } catch (e) { setError(errText(e)); setState('ask'); }
  };
  return (
    <>
      <input ref={pick} type="file" hidden aria-label={label} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setFile(f); setError(''); if (fresh) void open(f); }} />
      <Button type="button" variant={fresh ? 'quiet' : 'plain'} disabled={state === 'busy'} onClick={() => pick.current?.click()}>{state === 'busy' ? 'Opening' : label}</Button>
      {fresh && error && <p className="ui-error" role="alert">{error}</p>}
      <Sheet open={!!file && !fresh} onClose={close} title={state === 'later' ? 'Ready' : 'Open this file?'}>
        {state === 'later' ? <p>It opens when ChessLab starts again.</p> : (
          <>
            <p>Games, answers, ratings and settings come from <b>{file?.name}</b>. They take the place of what is here. What is here now is kept as a backup.</p>
            {error && <p className="ui-error" role="alert">{error}</p>}
            <p className="ui-row">
              <Button disabled={state === 'busy'} onClick={() => file && void open(file)}>{state === 'busy' ? 'Opening' : 'Open it'}</Button>
              <Button variant="plain" disabled={state === 'busy'} onClick={close}>No</Button>
            </p>
          </>
        )}
      </Sheet>
    </>
  );
}
