import { useCallback, useEffect, useState } from 'react';
import { api, errText } from '../../lib/api';
import { outbox } from '../../trainer/browser';
import type { DrillId, Result, VisionState } from './common';

const WAIT_MS = 3_000;

export function useVisionState() {
  const [state, setState] = useState<VisionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<VisionState>('/vision/state').then(setState).catch((e) => setError(errText(e))); }, []);
  const report = useCallback((drill: DrillId, success: boolean, o: Result & { level: number }) => new Promise<VisionState | null>((done) => {
    outbox.send('/vision/result', { drill, success, ...o, ts: Date.now() }, { ok: (s: VisionState) => { setState(s); done(s); }, refused: () => done(null) });
    window.setTimeout(() => done(null), WAIT_MS);
  }), []);
  return { state, report, error };
}
