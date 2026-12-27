import { useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './ui.css';

interface Bar { title: ReactNode; aside: ReactNode }
const EMPTY: Bar = { title: null, aside: null };
let bar: Bar = EMPTY;
let slot: HTMLElement | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export const useBar = (): Bar => useSyncExternalStore(subscribe, () => bar, () => EMPTY);

export function setBarSlot(el: HTMLElement | null): void { if (slot !== el) { slot = el; emit(); } }

const names: Bar[] = [];

export function usePageBar(title: string | null | undefined, aside?: string | null): void {
  useLayoutEffect(() => {
    const mine: Bar = { title: title || null, aside: aside || null };

    names.push(mine); bar = mine; emit();
    return () => { names.splice(names.indexOf(mine), 1); bar = names[names.length - 1] ?? EMPTY; emit(); };
  }, [title, aside]);
}

export function BarActions({ children }: { children: ReactNode }) {
  const el = useSyncExternalStore(subscribe, () => slot, () => null);
  return el ? createPortal(children, el) : null;
}

export function Page({ wide, className, children }: { wide?: boolean; className?: string; children?: ReactNode }) {
  return <div className={`page${wide ? ' table' : ''}${className ? ` ${className}` : ''}`}>{children}</div>;
}

export default Page;
