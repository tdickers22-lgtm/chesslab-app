import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModeNumbers } from '../../../../shared/modes';
import { api, errText } from '../../lib/api';
import type { Task, Trainer } from '../../trainer/trainer';

export function useNext<T>(t: Trainer, get: () => Promise<{ data: T; task: Task }>): { data: T | null; busy: boolean; error: string | null; next: () => void } {
  const [data, setData] = useState<T | null>(null), [busy, setBusy] = useState(true), [error, setError] = useState<string | null>(null);
  const run = useRef(0), ask = useRef(get);
  ask.current = get;
  const next = useCallback(() => {
    const me = ++run.current;
    t.stop();
    setBusy(true); setError(null);
    ask.current().then(({ data: d, task }) => { if (me === run.current) { setData(d); t.load({ ...task, key: `${task.key}.${me}` }); } })
      .catch((e) => { if (me === run.current) { setError(errText(e)); t.clear(); } })
      .finally(() => { if (me === run.current) setBusy(false); });
  }, [t]);
  useEffect(() => () => { run.current++; }, []);
  return { data, busy, error, next };
}

export function useModeNumbers(): { n: ModeNumbers | null; again: () => void } {
  const [n, setN] = useState<ModeNumbers | null>(null);
  const again = useCallback(() => { api<ModeNumbers>('/modes/numbers').then(setN).catch(() => {  }); }, []);
  useEffect(again, [again]);
  return { n, again };
}

export function lineText(fen: string, sans: readonly string[]): string {
  const [, side, , , , no] = fen.split(' ');
  let n = Number(no) || 1, white = side === 'w', out = '';
  sans.forEach((s, i) => { out += white ? `${out ? ' ' : ''}${n}.${s}` : i === 0 ? `${n}...${s}` : ` ${s}`; if (!white) n++; white = !white; });
  return out;
}

export const evalText = (cp: number): string => (Math.abs(cp) >= 10_000 ? (cp > 0 ? 'a won position' : 'a lost position') : Math.abs(cp) < 5 ? '0.0' : `${cp < 0 ? '\u2212' : '+'}${(Math.abs(cp) / 100).toFixed(1)}`);
