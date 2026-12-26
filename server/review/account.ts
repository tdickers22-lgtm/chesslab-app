import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../db/paths';
import { aiProvider, chatModels, type AiAccountView } from '../../shared/aiProviders';

export interface AiAccount { provider: string; base: string; key: string; model: string; models: string[] }
const FILE = path.join(DATA_DIR, 'ai.json');
let cached: AiAccount | null | undefined;

export function aiAccount(): AiAccount | null {
  if (cached !== undefined) return cached;
  try {
    const a = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Partial<AiAccount>;
    cached = typeof a.provider === 'string' && typeof a.base === 'string' && typeof a.model === 'string'
      ? { provider: a.provider, base: a.base, key: typeof a.key === 'string' ? a.key : '', model: a.model, models: Array.isArray(a.models) ? a.models.filter((x): x is string => typeof x === 'string') : [] } : null;
  } catch { cached = null; }
  return cached;
}
export function saveAiAccount(a: AiAccount | null): void {
  if (!a) { fs.rmSync(FILE, { force: true }); cached = null; return; }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.new`;
  fs.writeFileSync(tmp, JSON.stringify(a), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
  cached = a;
}
export function aiAccountView(a: AiAccount | null = aiAccount()): AiAccountView {
  return a ? { provider: a.provider, label: aiProvider(a.provider)?.label ?? a.provider, model: a.model, base: a.base, hasKey: !!a.key, keyEnd: a.key ? a.key.slice(-4) : null, models: a.models }
    : { provider: null, label: null, model: null, base: null, hasKey: false, keyEnd: null, models: [] };
}

export function checkBase(raw: string): string {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new Error('That is not a web address. It looks like https://example.com/v1'); }
  const home = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])/.test(u.hostname) || u.hostname.endsWith('.local');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && home)) throw new Error('The address must start with https://');
  return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
}

export const authHeaders = (a: Pick<AiAccount, 'provider' | 'key'>): Record<string, string> =>
  a.provider === 'anthropic' ? { 'x-api-key': a.key, 'anthropic-version': '2023-06-01' } : a.key ? { Authorization: `Bearer ${a.key}` } : {};

export async function listModels(a: Pick<AiAccount, 'provider' | 'base' | 'key'>): Promise<string[]> {
  const label = aiProvider(a.provider)?.label ?? 'The service';
  const url = a.provider === 'anthropic' ? `${a.base}/v1/models?limit=100` : `${a.base}/models`;

  const ask = (u: string) => fetch(u, { headers: { Accept: 'application/json', ...authHeaders(a) }, signal: AbortSignal.timeout(15_000), redirect: 'error' });
  let res: Response;
  try { if (a.provider === 'openrouter') { const own = await ask(`${a.base}/key`); res = own.ok ? await ask(url) : own; } else res = await ask(url); }
  catch { throw new Error(a.provider === 'local' ? 'Ollama does not answer. Start it and try again.' : `${label} does not answer. Check the address and the internet connection.`); }
  if (res.status === 401 || res.status === 403 || (res.status === 400 && ['google', 'xai'].includes(a.provider))) throw new Error(`${label} does not accept this key. Copy it again, the whole of it.`);
  if (!res.ok) throw new Error(`${label} answered ${res.status}.`);
  const j = await res.json().catch(() => null) as { data?: Array<{ id?: string; supported_parameters?: string[] }> } | null;
  const ids = (j?.data ?? []).filter((m) => !m.supported_parameters || m.supported_parameters.includes('tools')).map((m) => String(m.id ?? ''));
  return chatModels(a.provider, ids);
}
