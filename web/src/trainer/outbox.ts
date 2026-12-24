export interface OutboxItem { id: string; path: string; body: Record<string, unknown>; at: number }
export interface OutboxDeps {
  read(): OutboxItem[];
  write(items: OutboxItem[]): void;

  post(path: string, body: Record<string, unknown>): Promise<unknown>;
  later(fn: () => void, ms: number): () => void;
  now(): number;
  newId(): string;
}
type Heard = { ok?: (answer: any) => void; refused?: (e: Error) => void };

export const RETRY_MS = [1_000, 2_000, 5_000, 15_000, 30_000, 60_000];

const final = (status: number | undefined): boolean => status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;

export class Outbox {
  private heard = new Map<string, Heard>();
  private subs = new Set<() => void>();
  private busy = false;
  private tries = 0;
  private cancel: (() => void) | null = null;
  constructor(private d: OutboxDeps) {}

  send(path: string, body: Record<string, unknown>, heard: Heard = {}): string {
    const id = typeof body.clientId === 'string' ? body.clientId : this.d.newId();
    this.heard.set(id, heard);
    this.d.write([...this.d.read(), { id, path, body: { ...body, clientId: id }, at: this.d.now() }]);
    this.tell();
    void this.flush();
    return id;
  }

  get waiting(): number { return this.d.read().length; }

  get stuck(): boolean { return this.tries > 1; }
  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  private tell() { this.subs.forEach((f) => f()); }

  async flush(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.cancel?.(); this.cancel = null;
    try {
      for (;;) {
        const next = this.d.read()[0];
        if (!next) break;
        let answer: unknown, refused: Error | null = null;
        try { answer = await this.d.post(next.path, next.body); } catch (e) {
          if (!final((e as { status?: number }).status)) { this.again(); return; }
          refused = e as Error;
        }

        this.d.write(this.d.read().filter((x) => x.id !== next.id));
        this.tries = 0;
        const h = this.heard.get(next.id);
        this.heard.delete(next.id);
        try { if (refused) h?.refused?.(refused); else h?.ok?.(answer); } catch (e) { console.error('[outbox]', e); }
        if (refused) console.warn(`[outbox] ${next.path} refused: ${refused.message}`);
        this.tell();
      }
    } finally { this.busy = false; }
  }
  private again(): void {
    const ms = RETRY_MS[Math.min(this.tries, RETRY_MS.length - 1)];
    this.tries++;
    this.tell();
    this.cancel = this.d.later(() => { void this.flush(); }, ms);
  }
}
