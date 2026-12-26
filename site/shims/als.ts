type Ctx = Map<object, unknown>;
let current: Ctx = new Map();
const keep = (f: any): any => { if (typeof f !== 'function') return f; const c = current; return function (this: unknown, ...a: any[]) { const was = current; current = c; try { return f.apply(this, a); } finally { current = was; } }; };
const then = Promise.prototype.then;

Promise.prototype.then = function (this: Promise<any>, a: any, b: any) { return then.call(this, keep(a), keep(b)); } as any;
for (const n of ['setTimeout', 'setInterval', 'queueMicrotask'] as const) { const f = (globalThis as any)[n]; (globalThis as any)[n] = (g: any, ...a: any[]) => f(keep(g), ...a); }
export class AsyncLocalStorage<T> {
  run<R>(v: T, f: (...a: any[]) => R, ...a: any[]): R { const was = current; current = new Map(was).set(this, v); try { return f(...a); } finally { current = was; } }
  getStore(): T | undefined { return current.get(this) as T | undefined; }
  exit<R>(f: () => R): R { const was = current; current = new Map(was); current.delete(this); try { return f(); } finally { current = was; } }
}
export default { AsyncLocalStorage };
