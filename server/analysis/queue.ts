import type { Unit } from './plan';

export const MAX_TRIES = 2;

export class UnitQueue {
  private waiting: Array<{ unit: Unit; order: number }> = [];
  private readonly tries = new Map<string, number>();
  private idle: Array<() => void> = [];
  private running = 0;
  private closed = false;
  private seq = 0;
  private failure: unknown = null;

  add(units: readonly Unit[], rank: number): void {
    for (const unit of units) this.waiting.push({ unit, order: rank * 100_000 + this.seq++ });
    this.waiting.sort((a, b) => a.order - b.order);
    this.wake();
  }

  close(): void { this.closed = true; this.wake(); }

  fail(error: unknown): void {
    if (this.failure === null) this.failure = error ?? new Error('the analysis failed');
    this.waiting = [];
    this.closed = true;
    this.wake();
  }
  get error(): unknown { return this.failure; }

  get empty(): boolean { return this.closed && this.waiting.length === 0 && this.running === 0; }

  async next(): Promise<Unit | null> {
    for (;;) {
      const w = this.waiting.shift();
      if (w) { this.running++; return w.unit; }
      if (this.closed || this.failure !== null) return null;
      await new Promise<void>((resolve) => this.idle.push(resolve));
    }
  }

  done(): void { this.running--; this.wake(); }

  putBack(unit: Unit, error?: unknown): void {
    this.running--;
    if (error !== undefined) {
      const n = (this.tries.get(unit.key) ?? 0) + 1;
      this.tries.set(unit.key, n);
      if (n >= MAX_TRIES) { this.fail(error); return; }
    }
    if (this.failure === null) this.waiting.unshift({ unit, order: -1 });
    this.wake();
  }

  private wake(): void { for (const r of this.idle.splice(0)) r(); }
}
