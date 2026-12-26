import { HERE, SITE } from '../../../../shared/where';
import { useEffect, useState } from 'react';
import { api, errText } from '../../lib/api';
import { AI_PROVIDERS, aiProvider, type AiAccountView } from '../../../../shared/aiProviders';
import { Button } from '../../ui/Button';
import { Select } from '../../ui/Controls';
import { Sheet } from '../../ui/Sheet';
import { toast } from '../../ui/Toast';
import './settings.css';

export default function AiAccount({ onChange }: { onChange: () => void }) {
  const [at, setAt] = useState<AiAccountView | null>(null);
  const [open, setOpen] = useState(false);
  const [id, setId] = useState('openai');
  const [key, setKey] = useState('');
  const [base, setBase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<AiAccountView>('/ai').then(setAt).catch(() => setAt(null)); }, []);

  const p = aiProvider(id)!;
  const close = () => { setOpen(false); setKey(''); setError(null); };
  const connect = async () => {
    setBusy(true); setError(null);
    try {
      const v = await api<AiAccountView>('/ai', { json: { provider: id, key: key.trim(), base: base.trim() } });
      setAt(v); close(); toast(`${v.label} is connected. The Coach uses ${v.model}.`); onChange();
    } catch (e) { setError(errText(e)); }
    setBusy(false);
  };
  const model = async (m: string) => { try { setAt(await api<AiAccountView>('/ai', { method: 'PATCH', json: { model: m } })); onChange(); } catch (e) { toast(errText(e)); } };
  const forget = async () => { try { setAt(await api<AiAccountView>('/ai', { method: 'DELETE' })); toast(SITE ? 'The key is deleted from this browser.' : 'The key is deleted from this computer.'); onChange(); } catch (e) { toast(errText(e)); } };

  if (!at) return <span className="ui-muted">Not available</span>;
  return (
    <>
      {at.provider ? (
        <div className="ai-row">
          <span><b>{at.label}</b>{at.keyEnd && <span className="ui-muted"> key ending in {at.keyEnd}</span>}</span>
          <Select label="Model" value={at.model ?? ''} options={at.models.map((m) => ({ value: m, label: m }))} onChange={(m) => void model(m)} />
          <Button variant="plain" size="sm" onClick={() => setOpen(true)}>Change</Button>
          <Button variant="quiet" size="sm" onClick={() => void forget()}>Disconnect</Button>
        </div>
      ) : <Button variant="plain" onClick={() => setOpen(true)}>Connect</Button>}
      <Sheet open={open} onClose={close} title="Connect your AI account">
        <form className="ai-form" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
          <label>Service<Select label="Service" value={id} options={AI_PROVIDERS.filter((x) => !SITE || x.id !== 'local').map((x) => ({ value: x.id, label: x.label }))} onChange={(v) => { setId(v); setError(null); }} /></label>
          {(SITE ? p.siteNote ?? p.note : p.note) && <p className="ui-muted">{SITE ? p.siteNote ?? p.note : p.note}</p>}
          {!p.base && <label>Address<input type="url" value={base} onChange={(e) => setBase(e.target.value)} placeholder="https://example.com/v1" spellCheck={false} /></label>}
          {id !== 'local' && <label>Key<input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} aria-describedby="ai-where" /></label>}
          {p.keys && <p id="ai-where">Make one at <a href={`https://${p.keys}`} target="_blank" rel="noreferrer">{p.keys}</a></p>}
          {error && <p className="ui-error" role="alert">{error}</p>}
          <div className="ui-row">
            <Button type="submit" disabled={busy || (!p.keyless && !key.trim()) || (!p.base && !base.trim())}>{busy ? 'Checking' : 'Connect'}</Button>
            <Button variant="quiet" onClick={close}>Cancel</Button>
          </div>
          <p className="ui-muted">{id === 'local' ? 'Nothing leaves this computer.' : `The key stays ${HERE} and goes only to ${id === 'other' ? 'that address' : p.label}. Your questions and the position go there too. The service may charge you.`}</p>
        </form>
      </Sheet>
    </>
  );
}
