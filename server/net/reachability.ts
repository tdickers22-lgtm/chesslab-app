export interface NetStatus {

  online: boolean;

  since: number;
  consecutiveFailures: number;

  lastError: string | null;

  lastErrorCode: string | null;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;

  lastHost: string | null;
}

const FAIL_THRESHOLD = 2;

const s: NetStatus = {
  online: true,
  since: Date.now(),
  consecutiveFailures: 0,
  lastError: null,
  lastErrorCode: null,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastHost: null,
};

function unwrap(err: unknown): { code: string | null; host: string | null; msg: string } {
  let cur: any = err;
  let code: string | null = null;
  let host: string | null = null;
  const msg =
    err instanceof Error ? (err.message || err.name)
    : typeof err === 'string' ? err
    : JSON.stringify(err);

  for (let i = 0; i < 5 && cur && typeof cur === 'object'; i++) {
    if (!code && typeof cur.code === 'string') code = cur.code;

    if (!code && typeof cur.name === 'string' && (cur.name === 'AbortError' || cur.name === 'TimeoutError')) {
      code = cur.name === 'TimeoutError' ? 'ETIMEDOUT' : 'ABORT_ERR';
    }
    if (!host && typeof cur.hostname === 'string') host = cur.hostname;
    if (code && host) break;
    cur = cur.cause ?? (Array.isArray(cur.errors) ? cur.errors[0] : undefined);
  }
  return { code, host, msg };
}

export function markNetOk(host?: string): void {
  const now = Date.now();
  s.lastSuccessAt = now;
  s.consecutiveFailures = 0;
  s.lastError = null;
  s.lastErrorCode = null;
  if (host) s.lastHost = host;
  if (!s.online) { s.online = true; s.since = now; }
}

export function markNetFail(err: unknown, host?: string): void {
  const now = Date.now();
  const { code, host: h, msg } = unwrap(err);
  s.lastFailureAt = now;
  s.consecutiveFailures++;
  s.lastError = msg;
  s.lastErrorCode = code;
  if (host || h) s.lastHost = host ?? h;
  if (s.online && s.consecutiveFailures >= FAIL_THRESHOLD) { s.online = false; s.since = now; }
}

export function netStatus(): NetStatus {
  return { ...s };
}

export function isOffline(): boolean {
  return s.consecutiveFailures >= FAIL_THRESHOLD;
}
