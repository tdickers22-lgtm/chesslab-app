const real = globalThis.fetch.bind(globalThis);
const OWN = /^(user-agent|if-none-match|if-modified-since)$/i;

const ANTHROPIC = 'https://api.anthropic.com/';
const CHESSCOM = 'https://api.chess.com/';

globalThis.fetch = async (input: any, init: any = {}): Promise<Response> => {
  const url = String(input instanceof Request ? input.url : input);
  if (!/^https?:/.test(url) || url.startsWith(self.location.origin)) return real(input, init);
  const sent = new Headers(init.headers), known = sent.get('if-none-match');
  const headers = Object.fromEntries([...sent].filter(([k]) => !OWN.test(k)));
  if (url.startsWith(ANTHROPIC)) headers['anthropic-dangerous-direct-browser-access'] = 'true';
  const res = await real(input, { ...init, headers, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!url.startsWith(CHESSCOM) || !res.ok) return res;
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 0) * 1000;

  const ends = Date.parse(res.headers.get('expires') ?? ''), changed = Date.parse((res.headers.get('last-modified') ?? '').replace(/^\w+, (\d+)-(\w+)-(\d+) (\S+).*$/, '$1 $2 $3 $4 GMT'));
  const made = Number.isFinite(ends) ? ends - maxAge : Number.isFinite(changed) ? changed : Date.now(), age = Math.max(0, (Date.now() - made) / 1000);
  const etag = `"${res.headers.get('last-modified') ?? ''}${Number.isFinite(ends) ? ` ${ends}` : ''}"`;
  const out = new Headers(res.headers);
  out.set('age', String(Math.round(age))); out.set('etag', etag);
  if (known && known === etag) { void res.body?.cancel(); return new Response(null, { status: 304, headers: out }); }
  return new Response(res.body, { status: res.status, headers: out });
};
export {};
