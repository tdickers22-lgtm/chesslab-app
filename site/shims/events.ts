type Fn = (...a: any[]) => void;
export class EventEmitter {
  private _on = new Map<string, Fn[]>();
  on(e: string, f: Fn): this { this._on.set(e, [...(this._on.get(e) ?? []), f]); return this; }
  addListener(e: string, f: Fn): this { return this.on(e, f); }
  once(e: string, f: Fn): this { const g: Fn = (...a) => { this.off(e, g); f(...a); }; (g as any).f = f; return this.on(e, g); }
  off(e: string, f: Fn): this { this._on.set(e, (this._on.get(e) ?? []).filter((x) => x !== f && (x as any).f !== f)); return this; }
  removeListener(e: string, f: Fn): this { return this.off(e, f); }
  removeAllListeners(e?: string): this { if (e) this._on.delete(e); else this._on.clear(); return this; }
  listenerCount(e: string): number { return this._on.get(e)?.length ?? 0; }
  emit(e: string, ...a: any[]): boolean { const l = this._on.get(e) ?? []; for (const f of l) f(...a); return l.length > 0; }
  setMaxListeners(): this { return this; }
}
export default EventEmitter;
export const once = (t: EventEmitter, e: string) => new Promise<any[]>((r) => t.once(e, (...a) => r(a)));
