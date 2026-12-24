import { AsyncLocalStorage } from 'node:async_hooks';
import { getConfig, onConfigChange } from '../config';

export type SlotPriority = 'interactive' | 'background';

interface Hold { released: boolean }

interface SlotContext {
  priority?: SlotPriority;

  fastEngines?: boolean;
  hold?: Hold;
}

interface Waiter { burst: boolean; wanted: () => boolean; go: () => void }

export interface SlotStats {

  size: number;

  active: number;
  waitingInteractive: number;
  waitingBackground: number;

  granted: Record<SlotPriority, number>;

  nested: number;
}

export class EngineSlot {
  private readonly context = new AsyncLocalStorage<SlotContext>();
  private readonly waiting: Record<SlotPriority, Waiter[]> = { interactive: [], background: [] };
  private readonly granted: Record<SlotPriority, number> = { interactive: 0, background: 0 };
  private active = 0;

  private bursts = 0;

  private behind = 0;
  private stand = new AbortController();
  private nested = 0;

  constructor(private readonly sizeOf: () => number = () => 1) {}

  size(): number {
    let n: number;
    try { n = Math.floor(Number(this.sizeOf())); } catch { n = 1; }
    return Number.isFinite(n) && n >= 1 ? n : 1;
  }

  priority(): SlotPriority {
    return this.context.getStore()?.priority ?? 'interactive';
  }

  holding(): boolean {
    const hold = this.context.getStore()?.hold;
    return hold !== undefined && !hold.released;
  }

  background<T>(fn: () => T): T {
    return this.context.run({ ...this.context.getStore(), priority: 'background' }, fn);
  }

  interactive<T>(fn: () => T): T {
    return this.context.run({ ...this.context.getStore(), priority: 'interactive' }, fn);
  }

  interactiveEngines<T>(fn: () => T): T {
    return this.context.run({ ...this.context.getStore(), fastEngines: true }, fn);
  }

  enginePriority(): SlotPriority {
    const ctx = this.context.getStore();
    return ctx?.fastEngines || (ctx?.priority ?? 'interactive') === 'interactive' ? 'interactive' : 'background';
  }

  async run<T>(fn: () => Promise<T> | T, priority?: SlotPriority): Promise<T> {
    const ctx = this.context.getStore();
    if (ctx?.hold && !ctx.hold.released) {
      this.nested++;
      return fn();
    }
    const level = priority ?? ctx?.priority ?? 'interactive';
    await this.acquire(level);
    const hold: Hold = { released: false };
    try {
      return await this.context.run({ priority: level, fastEngines: ctx?.fastEngines, hold }, fn);
    } finally {
      hold.released = true;
      this.active--;
      if (level === 'background') this.behind--;
      this.drain();
    }
  }

  async share<T>(fn: () => Promise<T> | T, wanted: () => boolean = () => true): Promise<T> {
    const ctx = this.context.getStore();
    if (ctx?.hold && !ctx.hold.released) {
      this.nested++;
      return fn();
    }
    await this.acquire('interactive', true, wanted);
    const hold: Hold = { released: false };
    try {
      return await this.context.run({ priority: 'interactive', fastEngines: ctx?.fastEngines, hold }, fn);
    } finally {
      hold.released = true;
      this.active--;
      this.bursts--;
      this.drain();
    }
  }

  burstWanted(): boolean {
    return this.waiting.interactive.some((w) => w.burst && w.wanted());
  }

  burstSignal(): AbortSignal {
    return this.stand.signal;
  }

  wake(): void {
    const asked = this.burstWanted();
    this.drain();
    if (asked) this.standAside();
  }

  resize(): void {
    this.drain();
  }

  stats(): SlotStats {
    return {
      size: this.size(),
      active: this.active,
      waitingInteractive: this.waiting.interactive.length,
      waitingBackground: this.waiting.background.length,
      granted: { ...this.granted },
      nested: this.nested,
    };
  }

  private acquire(level: SlotPriority, burst = false, wanted: () => boolean = () => true): Promise<void> {
    return new Promise<void>((resolve) => {
      this.waiting[level].push({ burst, wanted, go: () => { this.granted[level]++; if (burst) this.bursts++; if (level === 'background') this.behind++; resolve(); } });
      this.drain();
      if (burst && wanted()) this.standAside();
    });
  }

  private standAside(): void {
    const stand = this.stand;
    this.stand = new AbortController();
    stand.abort();
  }

  private drain(): void {
    const size = this.size();
    const { interactive, background } = this.waiting;
    for (;;) {
      let next: Waiter | undefined;
      if (this.active < size) {
        const i = interactive.findIndex((w) => w.wanted());
        next = interactive.splice(Math.max(0, i), 1)[0] ?? background.shift();
      }
      else if (this.active - this.bursts < size) {
        const i = interactive.findIndex((w) => !w.burst);
        if (i >= 0) next = interactive.splice(i, 1)[0];
      }
      if (!next && !this.bursts && this.active - this.behind < size) {
        const i = interactive.findIndex((w) => w.wanted());
        if (interactive[i]?.burst) next = interactive.splice(i, 1)[0];
      }
      if (!next) return;
      this.active++;
      next.go();
    }
  }
}

function slotSize(): number {
  const fromEnv = Math.floor(Number(process.env.ENGINE_SLOT));
  if (Number.isFinite(fromEnv) && fromEnv >= 1) return fromEnv;
  return getConfig().engine.slot;
}

export const slot = new EngineSlot(slotSize);

onConfigChange(() => slot.resize());
