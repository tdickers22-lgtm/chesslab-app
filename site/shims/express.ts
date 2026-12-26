import { Buffer } from 'buffer';
import { EventEmitter } from './events';

export interface RawRequest { method: string; url: string; headers: Record<string, string>; body: Uint8Array | null }
export interface Sink { head(status: number, headers: Record<string, string>): void; chunk(b: Uint8Array): void; end(): void }
const enc = new TextEncoder(), dec = new TextDecoder();
const TYPES: Record<string, string> = { json: 'application/json; charset=utf-8', html: 'text/html; charset=utf-8', text: 'text/plain; charset=utf-8', txt: 'text/plain; charset=utf-8' };

class Req extends EventEmitter {
  method: string; url: string; originalUrl: string; baseUrl = ''; path: string; headers: Record<string, string>; query: Record<string, any> = {}; params: Record<string, string> = {}; body: any = undefined; ip = '127.0.0.1'; socket: any = new EventEmitter(); destroyed = false; complete = true; aborted = false; res: any;
  constructor(readonly raw: RawRequest) {
    super();
    const u = new URL(raw.url, 'http://chesslab');
    this.method = raw.method; this.url = this.originalUrl = u.pathname + u.search; this.path = u.pathname; this.headers = { host: 'chesslab', ...raw.headers };
    for (const k of new Set(u.searchParams.keys())) { const v = u.searchParams.getAll(k); this.query[k] = v.length > 1 ? v : v[0]; }
    this.socket.remoteAddress = '127.0.0.1';
  }
  get(h: string): string | undefined { return this.headers[h.toLowerCase()]; }
  header(h: string): string | undefined { return this.get(h); }
  is(t: string): boolean { return (this.headers['content-type'] ?? '').includes(t); }
}
class Res extends EventEmitter {
  statusCode = 200; headersSent = false; writableEnded = false; writableFinished = false; destroyed = false; locals: Record<string, any> = {}; private h: Record<string, string> = {}; req: any; app: any; socket: any = new EventEmitter();
  constructor(private sink: Sink) { super(); }
  status(n: number): this { this.statusCode = n; return this; }
  setHeader(k: string, v: unknown): this { this.h[k.toLowerCase()] = String(v); return this; }
  set(k: any, v?: unknown): this { if (typeof k === 'object') for (const [a, b] of Object.entries(k)) this.setHeader(a, b); else this.setHeader(k, v); return this; }
  header(k: any, v?: unknown): this { return this.set(k, v); }
  getHeader(k: string): string | undefined { return this.h[k.toLowerCase()]; }
  get(k: string): string | undefined { return this.getHeader(k); }
  removeHeader(k: string): void { delete this.h[k.toLowerCase()]; }
  type(t: string): this { return this.setHeader('content-type', TYPES[t] ?? t); }
  writeHead(n: number, h: Record<string, unknown> = {}): this { this.statusCode = n; this.set(h); this.flushHeaders(); return this; }
  flushHeaders(): void { if (!this.headersSent) { this.headersSent = true; this.sink.head(this.statusCode, this.h); } }
  write(c: any): boolean { if (this.writableEnded || this.destroyed) return false; this.flushHeaders(); this.sink.chunk(typeof c === 'string' ? enc.encode(c) : new Uint8Array(c)); return true; }
  end(c?: any): this { if (this.writableEnded) return this; if (c !== undefined && c !== null) this.write(c); this.flushHeaders(); this.writableEnded = this.writableFinished = true; this.sink.end(); this.emit('finish'); this.emit('close'); return this; }
  json(v: unknown): this { if (!this.h['content-type']) this.type('json'); return this.end(JSON.stringify(v)); }
  send(v: any): this { if (v && typeof v === 'object' && !(v instanceof Uint8Array)) return this.json(v); if (typeof v === 'string' && !this.h['content-type']) this.type('html'); return this.end(v); }
  sendStatus(n: number): this { return this.status(n).type('text').end(String(n)); }
  sendFile(p: string, o?: any, cb?: any): void { const done = typeof o === 'function' ? o : cb; void import('./fs').then(({ default: fs }) => { try { this.end(fs.readFileSync(o?.root ? `${o.root}/${p}` : p)); done?.(); } catch (e) { if (done) done(e); else this.sendStatus(404); } }); }
  redirect(a: any, b?: any): this { this.statusCode = typeof a === 'number' ? a : 302; return this.setHeader('location', b ?? a).end(); }
  destroy(): this { if (!this.destroyed) { this.destroyed = true; this.sink.end(); this.emit('close'); } return this; }

  gone(): void { if (this.writableEnded || this.destroyed) return; this.destroyed = true; this.req.aborted = true; this.req.destroyed = true; this.req.emit('close'); this.emit('close'); }
}

type Handler = (...a: any[]) => any;
interface Layer { method: string | null; match(p: string): { params: Record<string, string>; rest: string; base: string } | null; handlers: Handler[] }
function matcher(pattern: any, whole: boolean): Layer['match'] {
  if (Array.isArray(pattern)) { const all = pattern.map((p) => matcher(p, whole)); return (p) => { for (const m of all) { const r = m(p); if (r) return r; } return null; }; }
  if (pattern instanceof RegExp) return (p) => { const m = pattern.exec(p); return m ? { params: Object.fromEntries(m.slice(1).map((v, i) => [i, v])), rest: p, base: '' } : null; };
  const names: string[] = [];
  const src = String(pattern).replace(/\/+$/, '').split('/').map((s) => s.replace(/[.+()]/g, '\\$&').replace(/:(\w+)/g, (_m, n) => { names.push(n); return '([^/]+?)'; }).replace(/^\*(\w*)$/, (_m, n) => { names.push(n || '0'); return '(.*)'; })).join('/');
  const re = new RegExp(`^${src}${whole ? '/?$' : '(?=/|$)'}`, 'i');
  return (p) => { const m = re.exec(p); return m ? { params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1] ?? '')])), rest: p.slice(m[0].length) || '/', base: m[0] } : null; };
}
function makeRouter(): any {
  const layers: Layer[] = [], asParam = new Map<string, Handler>();
  const router: any = (req: any, res: any, out: Handler) => {
    let i = 0;
    const path = () => { const p = req.url.split('?')[0]; return p || '/'; };
    const next = (err?: any): void => {
      if (err === 'router' || err === 'route') err = undefined;
      const l = layers[i++];
      if (!l) { out(err); return; }
      const m = l.method && l.method !== req.method && !(l.method === 'GET' && req.method === 'HEAD') ? null : l.match(path());
      if (!m) { next(err); return; }
      const before = { url: req.url, base: req.baseUrl, params: req.params, path: req.path };
      let k = 0;
      const back = () => { req.url = before.url; req.baseUrl = before.base; req.params = before.params; req.path = before.path; };
      const step = (e?: any): void => {
        if (e === 'route') { back(); next(); return; }
        const h = l.handlers[k++];
        if (!h) { back(); next(e); return; }
        if (!l.method) { req.url = m.rest + (before.url.includes('?') ? before.url.slice(before.url.indexOf('?')) : ''); if (!req.url.startsWith('/')) req.url = `/${req.url}`; req.baseUrl = before.base + m.base; req.path = m.rest; }
        req.params = { ...before.params, ...m.params };
        const isError = h.length === 4;
        if (!!e !== isError) { step(e); return; }
        try { const r = e ? h(e, req, res, step) : h(req, res, step); if (r?.catch) r.catch((x: any) => step(x ?? new Error('rejected'))); } catch (x) { step(x ?? new Error('thrown')); }
      };
      const p = [...asParam].filter(([n]) => n in m.params);
      const prm = (e?: any): void => { const x = p.shift(); if (e || !x) step(e); else { req.params = { ...before.params, ...m.params }; x[1](req, res, prm, m.params[x[0]]); } };
      prm(err);
    };
    next();
  };
  router.use = (...a: any[]) => { const p = typeof a[0] === 'function' && !a[0].isPath ? '/' : a.shift(); layers.push({ method: null, match: p === '/' ? (x) => ({ params: {}, rest: x, base: '' }) : matcher(p, false), handlers: a.flat() }); return router; };
  router.param = (n: string, f: Handler) => { asParam.set(n, f); return router; };
  for (const m of ['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'all']) router[m] = (p: any, ...h: any[]) => { layers.push({ method: m === 'all' ? null : m.toUpperCase(), match: m === 'all' ? ((mm) => (x) => { const r = mm(x); return r && { ...r, rest: x, base: '' }; })(matcher(p, true)) : matcher(p, true), handlers: h.flat() }); return router; };
  router.route = (p: any) => { const r: any = {}; for (const m of ['get', 'post', 'put', 'patch', 'delete', 'all']) r[m] = (...h: any[]) => { router[m](p, ...h); return r; }; return r; };
  return router;
}
const body = (read: (b: Uint8Array, req: Req) => any, fits: (t: string) => boolean) => () => (req: Req, _res: any, next: Handler) => {
  if (req.body === undefined && req.raw.body?.length && fits(req.headers['content-type'] ?? '')) { try { req.body = read(req.raw.body, req); } catch (e) { next(Object.assign(e as Error, { status: 400, statusCode: 400 })); return; } }
  next();
};
const express: any = () => {
  const app = makeRouter();
  app.set = () => app; app.disable = () => app; app.enable = () => app; app.locals = {};
  app.handle = (raw: RawRequest, sink: Sink): { gone(): void } => {
    const req: any = new Req(raw), res: any = new Res(sink); req.res = res; res.req = req; req.app = res.app = app;
    app(req, res, (e?: any) => { if (res.headersSent) { res.end(); return; } if (e) { console.error('[server]', e); res.status(e.status ?? 500).json({ error: String(e.message ?? e) }); } else res.status(404).type('text').end(`Cannot ${req.method} ${req.originalUrl}`); });
    return res;
  };
  return app;
};
const json = body((b) => JSON.parse(dec.decode(b)), (t) => t.includes('json'));
express.json = (o?: any) => json.call(null, ...([o] as []));
express.text = body((b) => dec.decode(b), (t) => t.startsWith('text/'));
express.raw = body((b) => Buffer.from(b), (t) => t.includes('octet-stream') || t.startsWith('audio/'));
express.urlencoded = () => (_q: any, _s: any, n: Handler) => n();
express.static = () => (_q: any, _s: any, n: Handler) => n();
express.Router = makeRouter;
export default express;
export const Router = makeRouter;
