import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { getCard, judgeMove, type KeyMoment } from './reviewApi';
import { gradeTry, numberedSans, tryWinChances } from './reviewRules';
import { redo as reduce, redoPly, type Redo, type RedoAction } from './redo';
import { expectedPoints } from '../../../shared/parity/expected';
import type { MarkName } from '../ui/MoveMark';
import type { OverlayShape } from './overlays';

const REPLY_MS = 550;
const REPLY_PLIES = 5;
const MARK = { best: 'best', equal: 'excellent', good: 'good' } as const;

const after = (fen: string, uci: string): { san: string; fen: string } | null => {
  try {
    const c = new Chess(fen);
    const san = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
    return { san, fen: c.fen() };
  } catch { return null; }
};
const uciOf = (fen: string, san: string): string | null => {
  try { const m = new Chess(fen).move(san); return m.from + m.to + (m.promotion ?? ''); } catch { return null; }
};

export interface RedoBoard {
  fen: string;
  lastMove?: [string, string];
  canMove: boolean;
  badge: { square: string; mark: MarkName } | null;
  overlays: OverlayShape[];
}
export interface RedoRound {

  open: boolean;
  state: Redo | null;
  moment: KeyMoment | null;
  board: RedoBoard | null;
  anim: 'good' | 'bad' | null;

  best: { san: string; line: string[] } | null;
  start: (moments: readonly KeyMoment[], single?: boolean) => void;
  resume: () => void;
  close: () => void;

  momentOf: (ply: number) => KeyMoment | null;
  list: (moments: readonly KeyMoment[]) => void;
  play: (from: string, to: string, promotion?: string) => void;
  again: () => void;
  show: () => void;
  next: () => void;
  reset: () => void;
}

export function useRedo(gameId: string, rating: number | null): RedoRound {
  const [state, dispatch] = useReducer((s: Redo | null, a: RedoAction | { type: 'reset' }) => (a.type === 'reset' ? null : reduce(s, a)), null);
  const [open, setOpen] = useState(false);
  const [pool, setPool] = useState<ReadonlyMap<number, KeyMoment>>(new Map());

  const [answered, setAnswered] = useState(false);
  const [anim, setAnim] = useState<'good' | 'bad' | null>(null);

  const [deep, setDeep] = useState<Record<number, { san: string; line: string[] } | null>>({});

  const run = useRef(0);

  const ply = state ? redoPly(state) : null;
  const moment = ply === null ? null : pool.get(ply) ?? null;
  const stage = state?.stage ?? null, tried = state?.tried ?? null;

  const keep = useCallback((ms: readonly KeyMoment[]) => setPool((p) => new Map([...p, ...ms.map((m) => [m.ply, m] as const)])), []);
  const toStart = useCallback(() => { run.current++; setAnswered(false); setAnim(null); }, []);

  const best = useMemo(() => {
    if (!moment) return null;
    if (moment.verified && moment.bestSan) return { san: moment.bestSan, line: moment.bestLine };
    return deep[moment.ply] ?? (moment.bestSan ? { san: moment.bestSan, line: moment.bestLine } : null);
  }, [moment, deep]);

  const wantDeep = stage === 'shown' && !!moment && !moment.verified && !(moment.ply in deep);
  useEffect(() => {
    if (!wantDeep || !moment) return;
    const p = moment.ply;
    let dead = false;
    getCard(gameId, p)
      .then((c) => { if (!dead) setDeep((d) => ({ ...d, [p]: c.best.line?.sans.length ? { san: c.best.line.sans[0], line: c.best.line.sans } : null })); })
      .catch(() => { if (!dead) setDeep((d) => ({ ...d, [p]: null })); });
    return () => { dead = true; };
  }, [wantDeep, moment, gameId]);

  const play = useCallback((from: string, to: string, promotion?: string) => {
    if (!moment || (stage !== 'ask' && stage !== 'shown')) return;
    const uci = from + to + (promotion ?? '');
    const his = after(moment.fenBefore, uci);
    if (!his) return;
    const token = ++run.current;
    const mine = () => token === run.current;
    setAnswered(false);
    dispatch({ type: 'play', tried: { san: his.san, uci, fen: his.fen } });
    const right = (grade: 'best' | 'equal' | 'good') => { dispatch({ type: 'right', grade }); setAnim('good'); };

    if (best && his.san === best.san && (moment.verified || stage === 'shown')) { right('best'); return; }
    judgeMove(moment.fenBefore, uci, { rating }).then((r) => {
      if (!mine()) return;
      if (r.unavailable) { dispatch({ type: 'noEngine' }); return; }
      const grade = gradeTry(r, uci, rating) ?? (r.equivalent ? 'equal' : 'refused');
      if (grade !== 'refused') { right(grade); return; }
      const es = tryWinChances(moment.esBefore, {
        esBest: r.bestCp === null ? null : expectedPoints(r.bestCp, rating),
        esTry: r.playedCp === null ? null : expectedPoints(r.playedCp, rating),
      });
      const sans: string[] = [];
      let fen = his.fen;
      for (const u of (r.reply ?? []).slice(0, REPLY_PLIES)) {
        const x = after(fen, u);
        if (!x) break;
        sans.push(x.san);
        fen = x.fen;
      }
      const reply = sans.length ? { uci: r.reply![0], sans, line: numberedSans(his.fen, sans) } : null;
      dispatch({ type: 'wrong', refused: { san: his.san, fen: his.fen, reply, idea: r.idea ?? null, ...es } });
      setAnim('bad');
    }).catch(() => { if (mine()) dispatch({ type: 'noEngine' }); });
  }, [moment, stage, best, rating]);

  const reply = stage === 'wrong' ? state?.refused?.reply ?? null : null;
  useEffect(() => {
    if (!reply) return;
    const t = window.setTimeout(() => setAnswered(true), REPLY_MS);
    return () => window.clearTimeout(t);
  }, [reply]);
  useEffect(() => {
    if (!anim) return;
    const t = window.setTimeout(() => setAnim(null), 850);
    return () => window.clearTimeout(t);
  }, [anim]);

  const board = useMemo<RedoBoard | null>(() => {
    if (!moment) return null;
    const none = { badge: null, overlays: [] };
    if (tried && (stage === 'checking' || stage === 'wrong' || stage === 'right')) {
      const move = (u: string): [string, string] => [u.slice(0, 2), u.slice(2, 4)];
      const then = answered && reply ? after(tried.fen, reply.uci) : null;
      if (then) return { ...none, fen: then.fen, lastMove: move(reply!.uci), canMove: false };
      const grade = stage === 'right' ? state?.by[moment.ply]?.grade : null;
      return { ...none, fen: tried.fen, lastMove: move(tried.uci), canMove: false, badge: grade ? { square: tried.uci.slice(2, 4), mark: MARK[grade] } : null };
    }
    const arrow = stage === 'shown' && best ? uciOf(moment.fenBefore, best.san) : null;
    return { ...none, fen: moment.fenBefore, canMove: true, overlays: arrow ? [{ orig: arrow.slice(0, 2), dest: arrow.slice(2, 4), brush: 'best' }] : [] };
  }, [moment, tried, answered, reply, stage, state, best]);

  return {
    open: open && !!state, state, moment, board, anim, best,
    start: useCallback((ms, single = false) => {
      if (!ms.length) return;
      toStart();
      keep(ms);
      dispatch({ type: 'start', plies: ms.map((m) => m.ply), single });
      setOpen(true);
    }, [keep, toStart]),
    momentOf: useCallback((p) => pool.get(p) ?? null, [pool]),
    resume: useCallback(() => setOpen(true), []),
    close: useCallback(() => { dispatch({ type: 'close' }); setOpen(false); }, []),
    list: useCallback((ms) => { keep(ms); dispatch({ type: 'list', plies: ms.map((m) => m.ply) }); }, [keep]),
    play,
    again: useCallback(() => { toStart(); dispatch({ type: 'again' }); }, [toStart]),
    show: useCallback(() => { toStart(); dispatch({ type: 'show' }); }, [toStart]),
    next: useCallback(() => { toStart(); dispatch({ type: 'next' }); }, [toStart]),
    reset: useCallback(() => { toStart(); dispatch({ type: 'reset' }); setOpen(false); setPool(new Map()); setDeep({}); }, [toStart]),
  };
}
