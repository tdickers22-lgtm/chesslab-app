import { SITE } from '../../../shared/where';
export async function api<T = any>(path: string, opts?: RequestInit & { json?: any }): Promise<T> {
  const init: RequestInit = { ...opts };
  if (opts?.json !== undefined) {
    init.method = init.method || 'POST';
    init.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    init.body = JSON.stringify(opts.json);
  }
  let res: Response;
  try { res = await fetch(`/api${path}`, init); } catch (e) {
    if (init.signal?.aborted || (e as Error)?.name === 'AbortError') throw e;
    throw new Error(NO_ANSWER);
  }
  if (!res.ok) {
    const body = await res.text();
    let data: unknown; try { data = JSON.parse(body); } catch {  }
    throw Object.assign(new Error(`${res.status}: ${said(body, data, res.status)}`), { data });
  }
  return res.json();
}

export const NO_ANSWER = SITE ? 'ChessLab does not answer. Load the page again.' : 'ChessLab does not answer. Is the computer it runs on switched on?';

function said(body: string, data: unknown, status: number): string {
  const j = data as { note?: string; error?: string } | null | undefined;
  if (j?.note || j?.error) return String(j.note || j.error);
  return /^\s*</.test(body) || !body.trim() ? `The server answered with error ${status}` : body.trim();
}

export const errText = (e: unknown): string => String((e as Error)?.message ?? e).replace(/^\d{3}:\s*/, '');

export function wsUrl(path: string): string {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}${path}`;
}

export function newClientId(): string {
  const c = globalThis.crypto as (Crypto & { randomUUID?: () => string }) | undefined;
  return c?.randomUUID ? c.randomUUID() : `cid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
