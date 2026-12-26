const dir = (document.currentScript as HTMLScriptElement).src.replace(/page\.js.*$/, '');
const w = new Worker(`${dir}worker.js`, { type: 'module', name: 'chesslab' });
let id = 0;
const calls = new Map<number, { head(s: number, h: Record<string, string>): void; chunk(b: Uint8Array): void; end(): void; broken(): void }>(), socks = new Map<number, any>();
const net = window.fetch.bind(window);
const isApi = (u: URL) => u.origin === location.origin && /^\/(api|ws)(\/|$)/.test(u.pathname);

window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  if (!isApi(url)) return net(input, init);
  const q = new Request(url, input instanceof Request ? input : init), me = ++id;
  const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
  if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
  const headers = Object.fromEntries(q.headers), body = ['GET', 'HEAD'].includes(q.method) ? null : new Uint8Array(await q.arrayBuffer());
  return new Promise((ok, no) => {
    let begun = false, out: ReadableStreamDefaultController<Uint8Array> | null = null, over = false;
    const stop = () => { if (over) return; over = true; calls.delete(me); w.postMessage({ t: 'gone', id: me }); const e = new DOMException('aborted', 'AbortError'); no(e); try { out?.error(e); } catch {  } };
    signal?.addEventListener('abort', stop, { once: true });
    const stream = new ReadableStream<Uint8Array>({ start: (c) => { out = c; }, cancel: stop });
    calls.set(me, {
      head: (status, h) => { begun = true; ok(new Response([204, 205, 304].includes(status) ? null : stream, { status, headers: h })); },
      chunk: (b) => { if (!over) out!.enqueue(b); },
      end: () => { if (over) return; over = true; calls.delete(me); signal?.removeEventListener('abort', stop); out!.close(); },
      broken: () => { if (over) return; over = true; calls.delete(me); const e = new TypeError('the other tab was closed'); if (begun) out!.error(e); else no(e); },
    });
    w.postMessage({ t: 'req', id: me, r: { method: q.method, url: url.pathname + url.search, headers, body } });
  });
};
navigator.sendBeacon = (url, data) => { void window.fetch(url, { method: 'POST', body: data as BodyInit, keepalive: false }).catch(() => {}); return true; };

const RealSocket = window.WebSocket;
class Sock extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  readyState = 0; onopen: any = null; onmessage: any = null; onclose: any = null; onerror: any = null; private me = ++id;
  constructor(url: string) { super(); const u = new URL(url); socks.set(this.me, this); w.postMessage({ t: 'ws', id: this.me, url: u.pathname + u.search }); setTimeout(() => { this.readyState = 1; this.fire(new Event('open')); }); }
  fire(e: Event) { (this as any)[`on${e.type}`]?.(e); this.dispatchEvent(e); }
  send(d: string) { w.postMessage({ t: 'ws-in', id: this.me, d }); }
  close() { if (this.readyState === 3) return; this.readyState = 3; socks.delete(this.me); w.postMessage({ t: 'ws-end', id: this.me }); this.fire(new CloseEvent('close', { code: 1000 })); }
}
window.WebSocket = new Proxy(RealSocket, { construct: (_t, [u, p]) => (isApi(new URL(String(u).replace(/^ws/, 'http'))) ? new Sock(String(u)) as any : new RealSocket(u, p)) });

const site = ((window as any).chesslabSite = { steps: [] as Array<[string, number]>, failed: null as string | null, ready: false, forgets: false, puzzles: null as number | null });
const tell = () => window.dispatchEvent(new Event('chesslab-site'));

let box: HTMLElement | null = null;
function notice(title: string, text: string, button?: [string, () => void]): void {
  if (!document.body) { document.addEventListener('DOMContentLoaded', () => notice(title, text, button), { once: true }); return; }
  if (!box) { box = document.createElement('div'); box.id = 'site-notice'; box.setAttribute('role', 'status'); document.body.append(box); }
  box.replaceChildren();
  const inner = document.createElement('div'), h = document.createElement('h1'), p = document.createElement('p');
  h.textContent = title; p.textContent = text; inner.append(h, p);
  if (button) { const b = document.createElement('button'); b.textContent = button[0]; b.onclick = button[1]; inner.append(b); }
  box.append(inner);
}
function noNotice(): void { box?.remove(); box = null; }
const again: [string, () => void] = ['Try again', () => location.reload()];
function failed(why: string): void {
  site.failed = why; console.error('[chesslab]', why); tell();
  if (why === 'busy') notice('ChessLab is open somewhere else', 'Another tab or window of this browser is using it. Go on there, or close it and try again.', again);
  else if (!navigator.onLine) notice('No internet', 'ChessLab could not load. Try again when the connection is back.', again);
  else notice('ChessLab could not start', `It needs a newer browser: Chrome, Edge, Firefox or Safari from 2023 or later. (${why})`, again);
}
const slow = setTimeout(() => { if (!site.ready && !site.failed && !box) notice('ChessLab', 'Starting. The first time takes a little longer.'); }, 700);

let leaving = false;
w.onmessage = ({ data: m }) => {
  if (m.t === 'head') calls.get(m.id)?.head(m.status, m.headers);
  else if (m.t === 'chunk') calls.get(m.id)?.chunk(m.b);
  else if (m.t === 'end') calls.get(m.id)?.end();
  else if (m.t === 'broken') calls.get(m.id)?.broken();
  else if (m.t === 'ws-out') socks.get(m.id)?.fire(new MessageEvent('message', { data: m.d }));
  else if (m.t === 'ws-close') { const s = socks.get(m.id); if (s) { s.readyState = 3; socks.delete(m.id); s.fire(new CloseEvent('close', { code: m.code })); } }
  else if (m.t === 'step') site.steps.push([m.what, m.ms]);
  else if (m.t === 'ready') { site.ready = true; clearTimeout(slow); noNotice(); tell(); }
  else if (m.t === 'forgets') { site.forgets = true; tell(); }
  else if (m.t === 'puzzles') { site.puzzles = m.left; tell(); }
  else if (m.t === 'others') { if (m.awake) { if (box && !site.failed) noNotice(); } else notice('ChessLab is open in another tab', 'That tab is asleep, and only one can work at a time. Go on there, or close it: this one takes over by itself.'); }
  else if (m.t === 'restart') { if (!leaving) { leaving = true; location.assign('/'); } }
  else if (m.t === 'failed') failed(m.why);
};
w.onerror = (e) => { if (!site.ready) failed(e.message || 'the worker did not start'); };
w.postMessage({ t: 'start', dir });

const sw = navigator.serviceWorker;
if (sw && !(window as any).chesslabNoKeep) void sw.register('/sw.js').then(() => sw.ready).then((r) => {
  const fill = () => { if (!site.ready || site.forgets || (navigator as any).connection?.saveData) return; r.active?.postMessage('fill'); };
  setTimeout(fill, 15_000);
}).catch((e) => console.warn('[chesslab] not kept for offline:', e));

document.addEventListener('click', (e) => {
  const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!a || !isApi(new URL(a.href, location.href))) return;
  e.preventDefault();
  void window.fetch(a.href).then(async (res) => {
    if (!res.ok) throw new Error(String(res.status));
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'chesslab.db', to = document.createElement('a');
    to.href = URL.createObjectURL(await res.blob()); to.download = name; to.click();
    setTimeout(() => URL.revokeObjectURL(to.href), 60_000);
  }).catch((err) => console.error('[chesslab] the file was not made:', err));
}, true);
