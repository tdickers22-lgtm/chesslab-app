import { useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import './ui.css';

interface Msg { text: string; undo?: () => void; id: number }
let msg: Msg | null = null, n = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function toast(text: string, undo?: () => void): void { msg = { text, undo, id: ++n }; emit(); }

export function ToastHost() {
  const m = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => msg, () => null);
  useEffect(() => {
    if (!m) return;
    const t = window.setTimeout(() => { if (msg === m) { msg = null; emit(); } }, m.undo ? 8000 : 4000);
    return () => window.clearTimeout(t);
  }, [m]);
  if (!m) return null;
  return createPortal(
    <div className="ui-toast" role="status">
      <span>{m.text}</span>
      {m.undo && <button type="button" onClick={() => { m.undo!(); msg = null; emit(); }}>Undo</button>}
    </div>, document.body);
}
