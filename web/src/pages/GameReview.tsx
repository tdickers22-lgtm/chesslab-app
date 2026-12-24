import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { Chess } from 'chess.js';
import Board from '../components/Board';
import EvalBar from '../components/EvalBar';
import EngineLines from '../components/EngineLines';
import MoveList, { type MoveGlyph } from '../components/MoveList';
import { usePhone } from '../lib/usePhone';
import { Segmented } from '../ui/Tabs';
import Spinner from '../ui/Spinner';
import {
  getCard, getMoments, getReview, getThreats, judgeMove, markReviewed as postReviewed, moveLabel,
  prioritizeMissed, type EngineCard as Card, type KeyMoment, type ReviewPayload,
} from '../lib/reviewApi';
import { gameOfPgn, type BoundRun, type ChipContext } from '../lib/lineChips';
import {
  lineArrows, overlayFacts, overlayShapes, threatMoves,
  type OverlayShape, type OverlayToggles as Toggles, type ThreatMark,
} from '../lib/overlays';
import { holdTried, remapCurrent } from '../lib/momentList';
import { afterReview, getToday } from '../lib/todayApi';
import {
  addLine, addMove, branchPoint, deleteVariation, findByFen, gameNodeId, gamePly, lineEnd, nextOf, pathTo,
  treeFromGame, type MoveTree,
} from '../lib/moveTree';
import { useLiveEngine } from '../lib/useLiveEngine';
import { errorMarks } from '../lib/timeline';
import { linesAsked, liveBarReading, liveCache, storedReading, STORED_DEPTH_CLASS, liveSourceText } from '../lib/liveEngine';
import { liveVerdict, provisionalClasses, verdictText, type Verdict } from '../lib/verdict';
import { streamAnalysis, type AnalyzeProgress } from '../lib/analyzeStream';
import { namedMove, type NamedMove } from '../../../shared/chess/namedMove';
import { expectedPoints } from '../../../shared/parity/expected';
import KeyMoments, { MomentButtons, answered, freshMoment, type MomentState, type TryView } from './review/KeyMoments';
import {
  autoplayNext, findItFirstHidden, gradeTry, landVerdict, lineBarShown, loadErrorText, lockedMoment, numberedLine, playbackIntact,
  tryWinChances, variationMoveNote, type PlayedLine,
} from '../lib/reviewRules';
import { CLASS_META } from './review/classMeta';
import { MoveMark } from '../ui/MoveMark';
import EngineCard, { type QuickFacts } from './review/EngineCard';
import Header, { type HeaderStatus } from './review/Header';
import Summary from './review/Summary';
import Timeline from './review/Timeline';
import { bottomSide, moveName, setPrefs, usePrefs } from '../lib/settings';
import { Button, ButtonLink } from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { BarActions, Page, usePageBar } from '../ui/Page';
import StepBar from '../ui/StepBar';
import { TrainerLayout } from '../ui/TrainerLayout';
import CoachPanel from './review/CoachPanel';
import type { PendingAsk } from '../components/CoachChat';
import './review/review.css';

type Tab = 'moments' | 'moves' | 'summary' | 'coach';
type View =
  | { kind: 'game' }

  | { kind: 'try'; ply: number; fen: string; lastMove?: [string, string]; uci?: string }

  | { kind: 'line'; run: BoundRun; step: number; playing: boolean };

interface Played extends PlayedLine {
  ids: string[];
  text: string;

  quiet?: boolean;
}

interface Preview { fromFen: string; uci: string[] }

interface CardSlot { card: Card | null; loading: boolean; error: string | null }

const TAB_OPTIONS: ReadonlyArray<{ value: Tab; label: ReactNode }> = [
  { value: 'moments', label: 'Moments' },
  { value: 'moves', label: 'Moves' },
  { value: 'summary', label: 'Summary' },
  { value: 'coach', label: 'Coach' },
];
const LINE_STEP_MS = 650;
const REPLY_PLIES = 5;
const THREAT_DWELL_MS = 450;
const MOMENT_POLL_MS = 15_000;

const MOMENT_POLLS = 60;
const HIDDEN_TEXT = 'Hidden until you try or ask';
const NO_IDS: ReadonlySet<string> = new Set();
const LOCKED_LINES_TEXT = 'A key moment. Play your move on the board first.';

function sanOf(fen: string, uci: string): string | null {
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch { return null; }
}

const RESULT_WORD: Record<string, string> = { win: 'Won', loss: 'Lost', abandoned: 'Unfinished' };
const dayOf = (sec: number | null) => (sec ? new Date(sec * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

function numberedSans(fen: string, sans: string[]): string {
  let no = Number(fen.split(' ')[5]) || 1;
  let white = fen.split(' ')[1] !== 'b';
  return sans.map((san, i) => {
    const at = white ? `${no}.` : i === 0 ? `${no}...` : '';
    if (!white) no++;
    white = !white;
    return at + san;
  }).join(' ');
}

const nodeLabel = (n: { moveNo: number; mover: 'w' | 'b' | null; san: string | null }) => `${n.moveNo}${n.mover === 'b' ? '...' : '.'}${n.san ?? ''}`;

export default function GameReview() {
  const { id = '' } = useParams();
  const phone = usePhone();
  const prefs = usePrefs();
  const toggles = useMemo<Toggles>(() => ({ threats: prefs['review.threats'], checks: prefs['review.checks'], control: prefs['review.control'] }), [prefs]);
  const openAt = useRef(prefs['review.openAt']);
  openAt.current = prefs['review.openAt'];
  const [data, setData] = useState<ReviewPayload | null>(null);
  const [loadErr, setLoadErr] = useState<{ text: string; retry: boolean } | null>(null);

  const [reloads, setReloads] = useState(0);

  const [refining, setRefining] = useState(false);
  const [analysis, setAnalysis] = useState<AnalyzeProgress | null>(null);
  const [nodeId, setNodeId] = useState('g0');

  const [edited, setEdited] = useState<{ key: string; tree: MoveTree; mine: ReadonlySet<string> } | null>(null);
  const [played, setPlayed] = useState<Played | null>(null);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [tab, setTab] = useState<Tab>('moments');
  const [view, setView] = useState<View>({ kind: 'game' });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [moments, setMoments] = useState<KeyMoment[]>([]);
  const [verified, setVerified] = useState(false);

  const [recheckWait, setRecheckWait] = useState<string | null>(null);

  const [momentsNew, setMomentsNew] = useState(false);
  const [current, setCurrent] = useState(0);
  const [states, setStates] = useState<Record<number, MomentState>>({});
  const [tryView, setTryView] = useState<TryView | null>(null);
  const [anim, setAnim] = useState<'good' | 'bad' | null>(null);
  const [cards, setCards] = useState<Record<number, CardSlot>>({});
  const [threats, setThreats] = useState<Record<string, ThreatMark[]>>({});
  const [pending, setPending] = useState<PendingAsk | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [nextStep, setNextStep] = useState<{ label: string; to: string } | null>(null);
  const markingRef = useRef(false);
  const prioritizedRef = useRef(false);
  const cardReq = useRef<Set<number>>(new Set());
  const analysisAbort = useRef<AbortController | null>(null);

  const tryRun = useRef(0);

  const momentsRef = useRef<KeyMoment[]>([]);
  const currentRef = useRef(0);
  const tabRef = useRef<Tab>('moments');

  const tryingRef = useRef<number | null>(null);
  momentsRef.current = moments;
  currentRef.current = current;
  tabRef.current = tab;
  tryingRef.current = tryView?.ply ?? null;

  const takeMoments = useCallback((list: KeyMoment[], isVerified: boolean, keepPlace = false) => {
    const next = [...holdTried(list, momentsRef.current.find((m) => m.ply === tryingRef.current) ?? null)];
    const { index, kept } = remapCurrent(momentsRef.current, currentRef.current, next);
    momentsRef.current = next;
    currentRef.current = index;
    setMoments(next);
    setVerified(isVerified);
    setCurrent(index);
    if (kept || keepPlace) return;
    tryRun.current++;
    setTryView(null);
    setView((v) => (v.kind === 'try' ? { kind: 'game' } : v));
    if (tabRef.current !== 'moments') return;
    setView({ kind: 'game' });
    setPreview(null);
    setPlayed(null);
    const m = next[index];
    if (!m) return;
    setNodeId(gameNodeId(Math.max(0, m.ply - 1)));
    setStates((s) => ({ ...s, [m.ply]: { ...(s[m.ply] ?? freshMoment()), visited: true } }));
  }, []);

  const adopt = useCallback((d: ReviewPayload, first: boolean, keepPlace = false) => {
    setData(d);
    if (!first) { takeMoments(d.keyMoments?.moments ?? [], !!d.keyMoments?.verified, keepPlace); return; }
    const ms = d.keyMoments?.moments ?? [];
    momentsRef.current = ms;
    currentRef.current = 0;
    setMoments(ms);
    setVerified(!!d.keyMoments?.verified);
    setOrientation(bottomSide(d.game.color));
    setReviewed(!!d.reviewed);
    if (openAt.current === 'end') setNodeId(gameNodeId(d.game.plyCount));
    if (openAt.current === 'moment' && ms.length && !d.reviewed && d.game.analyzed) {
      setTab('moments');
      setCurrent(0);
      setNodeId(gameNodeId(Math.max(0, ms[0].ply - 1)));
      setStates({ [ms[0].ply]: { ...freshMoment(), visited: true } });
    } else {
      setTab('moves');
    }
  }, [takeMoments]);

  const startAnalysis = useCallback((gameId: string, again = false) => {
    analysisAbort.current?.abort();
    const ac = new AbortController();
    analysisAbort.current = ac;
    let adopted: ReviewPayload | null = null;
    if (again) {
      setRefining(true);
      void streamAnalysis(gameId, (s) => {
        if (ac.signal.aborted) return;
        if (s.status === 'done' && s.payload) adopt(s.payload, false);
        if (s.status !== 'running') setRefining(false);
      }, ac.signal);
      return;
    }

    let latest: AnalyzeProgress | null = null;
    let frame = 0;
    const draw = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!ac.signal.aborted) setAnalysis(latest);
    };
    void streamAnalysis(gameId, (s) => {
      if (ac.signal.aborted) return;
      latest = s;
      if (s.status !== 'running' || (s.payload && adopted !== s.payload)) draw();
      else if (!frame) frame = requestAnimationFrame(draw);
      if (s.payload && adopted !== s.payload) {
        adopted = s.payload;

        if (s.payload.provisional) setData(s.payload);
        else adopt(s.payload, false, true);

        if ((s.payload.keyMoments?.moments ?? []).length && tabRef.current !== 'moments') setMomentsNew(true);
      }
    }, ac.signal);
  }, [adopt]);

  useEffect(() => {
    let dead = false;
    setData(null); setLoadErr(null); setNodeId('g0'); setEdited(null); setPlayed(null); setView({ kind: 'game' }); setPreview(null); setTryView(null);
    setStates({}); setCards({}); setThreats({}); setPending(null); setCurrent(0); setReviewed(false); setNextStep(null); setAnalysis(null);
    setRefining(false); setRecheckWait(null); setMomentsNew(false);
    cardReq.current = new Set();
    markingRef.current = false;
    prioritizedRef.current = false;
    getReview(id)
      .then((d) => {
        if (dead) return;
        adopt(d, true);
        if (!d.game.analyzed) startAnalysis(id);
        else if (d.outdated) startAnalysis(id, true);
      })
      .catch((e) => { if (!dead) setLoadErr(loadErrorText(e)); });
    return () => { dead = true; analysisAbort.current?.abort(); analysisAbort.current = null; };
  }, [id, adopt, startAnalysis, reloads]);

  const analysedNow = !!data?.game.analyzed;
  useEffect(() => {
    if (!analysedNow || verified) return;
    let n = 0;
    const t = window.setInterval(() => {
      if (document.hidden) return;
      n++;
      getMoments(id).then((km) => {
        if (km.verified) { setRecheckWait(null); takeMoments(km.moments, true); }
        else setRecheckWait(km.waiting ?? null);
      }).catch(() => {});
      if (n >= MOMENT_POLLS) window.clearInterval(t);
    }, MOMENT_POLL_MS);
    return () => window.clearInterval(t);
  }, [id, analysedNow, verified, takeMoments]);

  const parsed = useMemo(() => {
    if (!data) return null;
    try {
      const c = new Chess();
      c.loadPgn(data.game.pgn);
      const hist = c.history({ verbose: true });
      if (!hist.length) return null;
      const ucis = hist.map((h) => h.from + h.to + (h.promotion ?? ''));
      return {
        startFen: hist[0].before,
        positions: [hist[0].before, ...hist.map((h) => h.after)],
        sans: hist.map((h) => h.san),
        ucis,
        key: `${hist[0].before}|${ucis.join(' ')}`,
      };
    } catch { return null; }
  }, [data]);

  const baseTree = useMemo(() => (parsed ? treeFromGame(parsed.startFen, parsed.ucis) : null), [parsed?.key]);
  const ownEdit = parsed && edited && edited.key === parsed.key ? edited : null;
  const tree = ownEdit ? ownEdit.tree : baseTree;
  const mineIds = ownEdit ? ownEdit.mine : NO_IDS;

  const setTree = useCallback((t: MoveTree, his: readonly string[] = []) => {
    if (!parsed) return;
    setEdited((e) => {
      const prev = e && e.key === parsed.key ? e.mine : NO_IDS;
      return { key: parsed.key, tree: t, mine: his.length ? new Set([...prev, ...his]) : prev };
    });
  }, [parsed]);

  const treeRef = useRef<{ key: string; tree: MoveTree } | null>(null);
  treeRef.current = parsed && tree ? { key: parsed.key, tree } : null;

  const maxPly = parsed ? parsed.sans.length : 0;
  const currentId = nodeId;
  const node = tree ? tree.nodes[currentId] ?? tree.nodes[tree.root] : null;
  const gp = tree && node ? gamePly(tree, node.id) : null;
  const anchorId = tree && node ? branchPoint(tree, node.id) : 'g0';

  const ply = tree ? tree.nodes[anchorId]?.ply ?? 0 : 0;
  const inVariation = !!node && !node.game;

  const userSide: 'w' | 'b' = data?.game.color === 'black' ? 'b' : 'w';
  const chip = useMemo<ChipContext>(() => ({ game: data ? gameOfPgn(data.game.pgn) : null }), [data]);

  const his = data?.game.userRating ?? null, theirs = data?.game.oppRating ?? null;
  const ratings = useMemo(() => (userSide === 'w' ? { w: his, b: theirs } : { w: theirs, b: his }), [userSide, his, theirs]);
  const streamEvals = analysis && analysis.status !== 'done' ? analysis.evals : null;
  const evalRows = useMemo(() => (data?.evals.length ? data.evals : streamEvals ?? []), [data, streamEvals]);
  const evalByPly = useMemo(() => new Map(evalRows.map((e) => [e.ply, e.cp])), [evalRows]);
  const classByPly = useMemo(() => new Map((data?.moves ?? []).map((m) => [m.ply, m])), [data]);
  const provisional = useMemo(
    () => (streamEvals && parsed && !(data?.moves?.length) ? provisionalClasses(streamEvals, parsed.ucis, parsed.startFen, ratings) : null),
    [streamEvals, parsed, data, ratings],
  );

  const settled = useMemo(() => (data?.provisional ? new Set(data.settled ?? []) : null), [data]);
  const moment = moments.length ? moments[Math.min(current, moments.length - 1)] : null;
  const momentState = moment ? states[moment.ply] : undefined;

  const goNode = useCallback((nid: string) => {
    tryRun.current++;
    setView({ kind: 'game' });
    setTryView((t) => (t && t.status === 'result' ? t : null));
    setPreview(null);
    setPlayed((p) => (p && p.playing ? { ...p, playing: false } : p));
    setNodeId(nid);
  }, []);

  const go = useCallback((p: number) => {
    goNode(gameNodeId(Math.max(0, Math.min(maxPly, p))));
  }, [maxPly, goNode]);

  const toTop = useCallback(() => { if (phone) document.querySelector('main')?.scrollTo(0, 0); }, [phone]);

  const selectMoment = useCallback((i: number) => {
    const m = moments[i];
    if (!m) return;
    setCurrent(i);
    setTab('moments');
    setMomentsNew(false);
    toTop();
    goNode(gameNodeId(Math.max(0, m.ply - 1)));

    if (i !== current) setTryView(null);
    setStates((s) => ({ ...s, [m.ply]: { ...(s[m.ply] ?? freshMoment()), visited: true } }));
  }, [moments, goNode, current, toTop]);

  const patchMoment = useCallback((p: number, f: (s: MomentState) => MomentState) => {
    setStates((s) => ({ ...s, [p]: f(s[p] ?? freshMoment()) }));
  }, []);

  const markReviewed = useCallback(() => {
    if (!id || markingRef.current) return;
    markingRef.current = true;
    postReviewed(id).then(() => setReviewed(true)).catch(() => { markingRef.current = false; });
  }, [id]);

  const allVisited = !!data?.game.analyzed && moments.length > 0 && moments.every((m) => states[m.ply]?.visited);
  const sendMissed = useCallback(() => {
    if (prioritizedRef.current) return;
    prioritizedRef.current = true;
    const missed = moments.filter((m) => !states[m.ply]?.found).map((m) => m.ply);
    if (missed.length && data?.drills !== false) prioritizeMissed(id, missed).catch(() => { prioritizedRef.current = false; });
  }, [moments, states, id, data?.drills]);
  useEffect(() => {
    if (!allVisited) return;
    if (!reviewed) markReviewed();
    if (moments.every((m) => answered(states[m.ply]))) sendMissed();
  }, [allVisited, reviewed, markReviewed, moments, states, sendMissed]);

  const finished = reviewed && (allVisited || (!!data?.game.analyzed && verified && !moments.length));
  useEffect(() => {
    if (!finished || !id) return;
    let dead = false;
    getToday()
      .then((t) => { if (!dead) setNextStep(afterReview(t.next, id)); })
      .catch(() => { if (!dead) setNextStep(afterReview(null, id)); });
    return () => { dead = true; };
  }, [finished, id]);
  const leaveRef = useRef<() => void>(() => {});
  leaveRef.current = () => { if (allVisited) sendMissed(); };
  useEffect(() => () => leaveRef.current(), [id]);

  const loadCard = useCallback((p: number) => {
    if (!id || p < 1 || cardReq.current.has(p)) return;
    cardReq.current.add(p);
    setCards((c) => ({ ...c, [p]: { card: null, loading: true, error: null } }));
    getCard(id, p)
      .then((card) => setCards((x) => ({ ...x, [p]: { card, loading: false, error: null } })))
      .catch((e) => {
        cardReq.current.delete(p);
        const msg = String(e?.message ?? e);
        setCards((x) => ({ ...x, [p]: { card: null, loading: false, error: msg.startsWith('503') ? 'The engine is not available right now.' : 'No engine card for this move.' } }));
      });
  }, [id]);

  const onTry = useCallback(() => {
    if (!moment) return;
    goNode(gameNodeId(Math.max(0, moment.ply - 1)));
    setPlayed(null);
    setView({ kind: 'try', ply: moment.ply, fen: moment.fenBefore });
    setTryView({ status: 'ready', ply: moment.ply });
  }, [moment, goNode]);

  const onShow = useCallback(() => {
    if (!moment) return;
    patchMoment(moment.ply, (s) => ({ ...s, shown: true }));
    tryRun.current++;
    setView({ kind: 'game' });
    setPreview(null);
    setPlayed(null);
    setTryView((t) => (t && t.status === 'result' ? t : null));
    setNodeId(gameNodeId(Math.max(0, moment.ply - 1)));
    loadCard(moment.ply);
  }, [moment, patchMoment, loadCard]);

  const onAsk = useCallback(() => {
    if (!moment || !parsed) return;
    patchMoment(moment.ply, (s) => ({ ...s, asked: true }));
    const label = moveLabel(moment.ply, moment.san, parsed.startFen);
    goNode(gameNodeId(moment.ply));
    setTab('coach');
    setPending({ question: moment.kind === 'missed' ? `What did I miss with ${label}?` : `Why was ${label} bad?`, nonce: Date.now(), ply: moment.ply });
  }, [moment, parsed, patchMoment, goNode]);

  const pendingSent = useCallback((nonce: number) => {
    setPending((p) => (p && p.nonce === nonce ? null : p));
  }, []);

  const enterTry = useCallback((gameKey: string | null, mPly: number, uci: string, token: number, reply: string | null = null) => {
    const cur = treeRef.current;
    if (!cur || cur.key !== gameKey) return;
    const r = addMove(cur.tree, gameNodeId(Math.max(0, mPly - 1)), uci);
    if (!r.id) return;
    const added = !r.tree.nodes[r.id]?.game;
    const answer = reply ? addLine(r.tree, r.id, [reply]) : null;
    if (r.created || added || answer) setTree(answer?.tree ?? r.tree, added ? [r.id] : []);
    if (token !== tryRun.current) return;
    setView({ kind: 'game' });
    setNodeId(r.id);
    if (answer?.ids.length) setPlayed({ from: r.id, ids: answer.ids, next: 0, playing: true, text: '', quiet: true });
  }, [setTree]);

  const judgeTry = useCallback(async (m: KeyMoment, from: string, to: string, promotion?: string) => {
    const base = m.fenBefore;
    const c = new Chess(base);
    let san: string;
    try { san = c.move({ from, to, promotion }).san; } catch { return; }
    const uci = from + to + (promotion ?? '');
    const mPly = m.ply;
    const token = ++tryRun.current;
    const gameKey = treeRef.current?.key ?? null;
    setPreview(null);
    setPlayed(null);
    setNodeId(gameNodeId(Math.max(0, mPly - 1)));
    setView({ kind: 'try', ply: mPly, fen: c.fen(), lastMove: [from, to], uci });
    setTryView({ status: 'checking', ply: mPly, san });
    patchMoment(mPly, (s) => ({ ...s, tries: s.tries + 1 }));

    const settle = (tv: TryView, flash: 'good' | 'bad' | null = null, reply: string | null = null) => {
      const sameRun = token === tryRun.current;
      const ms = momentsRef.current;
      const momentPly = ms.length ? ms[Math.min(currentRef.current, ms.length - 1)].ply : null;
      setTryView((t) => landVerdict(t, tv, { sameRun, momentPly }));
      if (flash && sameRun) setAnim(flash);
      enterTry(gameKey, mPly, uci, token, reply);
    };

    if (m.verified && m.bestSan && san === m.bestSan) {
      patchMoment(mPly, (s) => ({ ...s, found: true }));
      settle({ status: 'result', ply: mPly, san, verdict: 'found', grade: 'best' }, 'good');
      return;
    }
    try {
      const r = await judgeMove(base, uci, { rating: his });
      if (r.unavailable) { settle({ status: 'result', ply: mPly, san, verdict: 'unavailable' }); return; }
      const grade = gradeTry(r, uci, his) ?? (r.equivalent ? 'equal' : 'refused');
      if (grade !== 'refused') {
        patchMoment(mPly, (s) => ({ ...s, found: true }));
        settle({ status: 'result', ply: mPly, san, verdict: 'found', grade }, 'good');
      } else {

        const es = tryWinChances(m.esBefore, {
          esBest: r.bestCp === null ? null : expectedPoints(r.bestCp, his),
          esTry: r.playedCp === null ? null : expectedPoints(r.playedCp, his),
        });
        const sans = (r.reply ?? []).slice(0, REPLY_PLIES).reduce<{ fen: string; out: string[] }>((a, u) => {
          const x = new Chess(a.fen);
          try { a.out.push(x.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); a.fen = x.fen(); } catch {  }
          return a;
        }, { fen: c.fen(), out: [] }).out;
        const reply = sans.length ? { fen: c.fen(), sans, line: numberedSans(c.fen(), sans), idea: r.idea ?? null } : null;
        settle({ status: 'result', ply: mPly, san, verdict: 'miss', ...es, reply }, 'bad', reply ? r.reply![0] : null);
      }
    } catch {
      settle({ status: 'result', ply: mPly, san, verdict: 'unavailable' });
    }
  }, [patchMoment, enterTry, his]);

  const onRetry = useCallback(() => {
    if (!moment) return;
    tryRun.current++;
    setPreview(null);
    setPlayed(null);
    setNodeId(gameNodeId(Math.max(0, moment.ply - 1)));
    setView({ kind: 'try', ply: moment.ply, fen: moment.fenBefore });
    setTryView({ status: 'ready', ply: moment.ply });
  }, [moment]);

  const verdictOn = tryView?.status === 'result', shownNow = !!momentState?.shown;
  const shownCard = shownNow && !!moment && !!cards[moment.ply]?.card;
  useEffect(() => {
    if (tab !== 'moments' || (!verdictOn && !shownNow)) return;
    document.querySelector(shownNow ? '.km-card .ecard' : '.km-verdict')?.scrollIntoView({ block: 'nearest' });
  }, [phone, tab, verdictOn, shownNow, shownCard]);

  useEffect(() => {
    if (!anim) return;
    const t = window.setTimeout(() => setAnim(null), 850);
    return () => window.clearTimeout(t);
  }, [anim]);

  const atMoment = tab === 'moments' && !!moment && view.kind === 'game' && !inVariation && ply === moment.ply - 1;
  const nodeFen = node?.fen ?? '';
  const lineFen = view.kind === 'line' ? (view.step === 0 ? view.run.fromFen : view.run.fens[view.step - 1]) : null;

  const posFen = view.kind === 'try' ? view.fen : lineFen ?? nodeFen;

  const locked = view.kind === 'try' ? null : lockedMoment(moments, states, { fen: posFen || null, gamePly: view.kind === 'game' ? gp : null });
  const overlaysHidden = findItFirstHidden({ locked: !!locked && prefs['review.hideBest'], tryStatus: view.kind === 'try' ? tryView?.status ?? 'ready' : null });
  const boardFen = preview ? preview.fromFen : posFen;
  const boardLast: [string, string] | undefined = preview && preview.fromFen !== posFen ? undefined
    : view.kind === 'try' ? view.lastMove
    : view.kind === 'line' ? (view.step > 0 ? [view.run.uci[view.step - 1].slice(0, 2), view.run.uci[view.step - 1].slice(2, 4)] : undefined)
    : node?.uci ? [node.uci.slice(0, 2), node.uci.slice(2, 4)] : undefined;

  const parentFen = inVariation && tree && node?.parent ? tree.nodes[node.parent]?.fen ?? null : null;

  const resting = !!data && !data.game.analyzed && analysis?.status !== 'error' && view.kind === 'game' && !inVariation;
  const live = useLiveEngine(posFen || null, { enabled: prefs['review.engine'] && !overlaysHidden && !!posFen && !resting, multipv: linesAsked(prefs['review.lines']), prereq: view.kind === 'game' ? parentFen : null });
  const liveSnap = live.snap;
  const storedCp = view.kind === 'game' && !inVariation && node ? evalByPly.get(node.ply + 1) : undefined;
  const liveDeep = !!liveSnap && (!!liveSnap.terminal || liveSnap.depth >= STORED_DEPTH_CLASS);
  const useStored = storedCp !== undefined && !liveDeep;
  const bar = useStored ? storedReading(storedCp) : liveBarReading(liveSnap);
  const barSource = useStored || resting ? 'Game analysis' : liveSourceText(liveSnap, live.status);

  const verdictOf = useCallback((nid: string): Verdict | null => {
    if (!tree) return null;
    const n = tree.nodes[nid];
    if (!n || n.game || !n.parent || !n.uci || !n.san) return null;
    const parent = tree.nodes[n.parent];
    return liveVerdict(liveCache.get(parent.fen, linesAsked(prefs['review.lines']))?.snap, liveCache.get(n.fen, linesAsked(prefs['review.lines']))?.snap, { uci: n.uci, san: n.san }, n.mover ? ratings[n.mover] : null);

  }, [tree, live.rev, ratings, prefs['review.lines']]);
  const verdict = inVariation && node && view.kind === 'game' ? verdictOf(node.id) : null;

  const nameMove = useCallback((question: string): NamedMove | null => {
    if (!parsed) return null;
    const plies = parsed.sans.map((san, i) => {
      const f = parsed.positions[i].split(' ');
      const mover = f[1] === 'b' ? 'b' as const : 'w' as const;
      return { ply: i + 1, moveNo: Number(f[5]) || Math.floor(i / 2) + 1, mover, isUser: mover === userSide, san, fenBefore: parsed.positions[i] };
    });
    const inLine = tree && node && !node.game && view.kind === 'game' ? pathTo(tree, node.id).map((x) => tree.nodes[x]).filter((n) => !n.game) : [];
    return namedMove(question, plies, ply || null, inLine.length ? { sans: inLine.map((n) => n.san ?? ''), fens: [parentFen ?? node!.fen, node!.fen] } : null);
  }, [parsed, userSide, tree, node, view.kind, ply, parentFen]);

  const coachLine = useMemo(() => {
    if (!tree || !node || node.game || view.kind !== 'game') return null;
    const path = pathTo(tree, node.id);
    const nodes = path.slice(path.indexOf(anchorId) + 1).map((x) => tree.nodes[x]);
    if (!nodes.length || nodes.some((n) => !n.uci)) return null;
    return { from: ply, uci: nodes.map((n) => n.uci as string), label: numberedLine(nodes) };
  }, [tree, node, view.kind, anchorId, ply]);

  const glyphOf = useCallback((nid: string): MoveGlyph | null => {
    if (!tree) return null;
    const n = tree.nodes[nid];
    if (!n || n.ply === 0) return null;
    if (n.game) {
      const c = classByPly.get(n.ply)?.cls ?? provisional?.get(n.ply)?.cls;
      return c ? { cls: c, label: CLASS_META[c].label, open: c !== 'book' && (settled ? !settled.has(n.ply) : !classByPly.has(n.ply)) } : null;
    }
    const v = verdictOf(nid);
    return v ? { cls: v.cls, label: CLASS_META[v.cls].label } : null;
  }, [tree, classByPly, provisional, settled, verdictOf]);

  const showBoard = useCallback(() => {
    if (!phone) return;
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.querySelector('.rv')?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  }, [phone]);

  const playLine = useCallback((run: BoundRun) => {
    setPreview(null);
    setTryView((t) => (t && t.status === 'result' ? t : null));
    if (!tree) return;
    const from = findByFen(tree, run.fromFen, [...pathTo(tree, currentId)].reverse());
    if (!from) { setPlayed(null); setView({ kind: 'line', run, step: 0, playing: true }); return; }
    const { tree: t2, ids } = addLine(tree, from, run.uci);
    if (!ids.length) return;
    tryRun.current++;
    setTree(t2);
    setView({ kind: 'game' });
    setNodeId(from);
    setPlayed({ from, ids, next: 0, playing: true, text: run.text });
  }, [tree, currentId, setTree]);

  const playUci = useCallback((ucis: string[]) => {
    if (!tree || !node || view.kind !== 'game') return;
    const { tree: t2, ids } = addLine(tree, node.id, ucis);
    if (!ids.length) return;
    setTree(t2);
    setPreview(null);
    setPlayed(null);
    setNodeId(ids[ids.length - 1]);
    showBoard();
  }, [tree, node, view.kind, setTree, showBoard]);

  const onBoardMove = useCallback((from: string, to: string, promotion?: string) => {
    if (view.kind === 'try') {
      if (tryView?.status === 'ready' && moment) void judgeTry(moment, from, to, promotion);
      return;
    }
    if (view.kind !== 'game' || !tree || !node) return;

    if (locked) {
      const i = moments.indexOf(locked);
      if (i >= 0) setCurrent(i);
      setTab('moments');
      patchMoment(locked.ply, (s) => ({ ...s, visited: true }));
      void judgeTry(locked, from, to, promotion);
      return;
    }
    const r = addMove(tree, node.id, from + to + (promotion ?? ''));
    if (!r.id) return;
    const added = !r.tree.nodes[r.id]?.game;
    if (r.created || (added && !mineIds.has(r.id))) setTree(r.tree, added ? [r.id] : []);
    tryRun.current++;
    setPreview(null);
    setPlayed((p) => (p && p.playing ? { ...p, playing: false } : p));
    setTryView((t) => (t && t.status === 'result' ? t : null));
    setNodeId(r.id);
    if (added && tab === 'moments') setTab('moves');
  }, [view.kind, tryView?.status, judgeTry, moment, tree, node, locked, moments, patchMoment, mineIds, setTree, tab]);

  const deleteVar = useCallback((start: string) => {
    if (!tree) return;
    const r = deleteVariation(tree, start);
    if (!r.parent) return;
    setTree(r.tree);

    if (played && !playbackIntact(r.tree, played)) setPlayed(null);
    if (!r.tree.nodes[nodeId]) setNodeId(r.parent);
  }, [tree, nodeId, played, setTree]);

  const lineShown = !!tree && !played?.quiet && lineBarShown(tree, played, currentId);

  const backToGame = useCallback(() => {
    if (view.kind === 'try' || view.kind === 'line') { go(ply); return; }
    if (tree) goNode(branchPoint(tree, played && lineShown ? played.from : currentId));
  }, [view.kind, go, ply, tree, goNode, currentId, played, lineShown]);

  const stopLine = useCallback(() => setPlayed((p) => (p ? { ...p, playing: false } : p)), []);

  useEffect(() => {
    if (view.kind !== 'line' || !view.playing) return;
    if (view.step >= view.run.uci.length) { setView({ ...view, playing: false }); return; }
    const t = window.setTimeout(() => setView((v) => (v.kind === 'line' ? { ...v, step: v.step + 1 } : v)), view.step === 0 ? 350 : LINE_STEP_MS);
    return () => window.clearTimeout(t);
  }, [view]);

  useEffect(() => {
    if (!played?.playing || !tree) return;
    const to = autoplayNext(tree, played, nodeId);
    if (!to) { setPlayed((p) => (p && p.playing ? { ...p, playing: false } : p)); return; }
    const t = window.setTimeout(() => {
      setNodeId(to);
      setPlayed((p) => (p ? { ...p, next: p.next + 1 } : p));
    }, played.next === 0 ? 350 : LINE_STEP_MS);
    return () => window.clearTimeout(t);
  }, [played, nodeId, tree]);

  const stepBy = useCallback((d: -1 | 1) => {
    if (view.kind === 'line') {
      setView({ ...view, playing: false, step: Math.max(0, Math.min(view.run.uci.length, view.step + d)) });
      return;
    }
    setPlayed((p) => (p && p.playing ? { ...p, playing: false } : p));

    if (view.kind === 'try') { go(view.uci && d < 0 ? ply : ply + d); return; }
    if (!tree || !node) return;
    const to = d < 0 ? node.parent : nextOf(tree, node.id);
    if (to) goNode(to);
  }, [view, tree, node, go, ply, goNode]);

  const goFromList = useCallback((nid: string) => { goNode(nid); showBoard(); }, [goNode, showBoard]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      switch (e.key) {
        case 'ArrowLeft': e.preventDefault(); stepBy(-1); break;
        case 'ArrowRight': e.preventDefault(); stepBy(1); break;
        case 'ArrowUp': if (moments.length) { e.preventDefault(); selectMoment(Math.max(0, current - 1)); } break;
        case 'ArrowDown': if (moments.length) { e.preventDefault(); selectMoment(Math.min(moments.length - 1, current + 1)); } break;
        case 'Home': e.preventDefault(); go(0); break;
        case 'End': e.preventDefault(); if (tree && node && inVariation) goNode(lineEnd(tree, node.id)); else go(maxPly); break;
        case 'Escape': if (view.kind !== 'game' || inVariation || preview || lineShown) { e.preventDefault(); backToGame(); } break;
        case 'f': case 'F': setOrientation((o) => (o === 'white' ? 'black' : 'white')); break;
        default:
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, lineShown, stepBy, tree, node, go, goNode, maxPly, moments.length, current, selectMoment, inVariation, preview, backToGame]);

  const facts = useMemo(() => {
    if (!posFen || view.kind !== 'game') return null;
    try { return overlayFacts(posFen, userSide); } catch { return null; }
  }, [posFen, view.kind, userSide]);

  const wantThreats = toggles.threats && !overlaysHidden && view.kind === 'game' && !preview && !!posFen;
  useEffect(() => {
    if (!wantThreats || threats[posFen]) return;
    const ac = new AbortController();
    const t = window.setTimeout(() => {
      getThreats(posFen, ac.signal)
        .then((r) => setThreats((m) => ({ ...m, [posFen]: threatMoves(r.lines) })))
        .catch(() => { if (!ac.signal.aborted) setThreats((m) => ({ ...m, [posFen]: [] })); });
    }, THREAT_DWELL_MS);
    return () => { window.clearTimeout(t); ac.abort(); };
  }, [wantThreats, posFen, threats]);

  const overlays = useMemo<OverlayShape[]>(() => {
    if (preview) return lineArrows(preview.uci);
    if (view.kind !== 'game' || overlaysHidden) return [];
    const shapes = overlayShapes(facts, toggles, threats[posFen] ?? []);
    if (atMoment && moment && momentState?.shown) {
      const card = cards[moment.ply]?.card;
      const bestUci = card?.best.line?.uci[0] ?? null;
      const fallback = moment.bestSan ? (() => { try { const m = new Chess(moment.fenBefore).move(moment.bestSan!); return m.from + m.to; } catch { return null; } })() : null;
      const best = bestUci ?? fallback;
      if (best) shapes.push({ orig: best.slice(0, 2), dest: best.slice(2, 4), brush: 'best' });
      try {
        const pm = new Chess(moment.fenBefore).move(moment.san);
        shapes.push({ orig: pm.from, dest: pm.to, brush: 'played' });
      } catch {  }
    }
    return shapes;
  }, [preview, view.kind, overlaysHidden, facts, toggles, threats, posFen, atMoment, moment, momentState?.shown, cards]);

  const nodeGlyph = view.kind === 'game' && !preview && node && node.uci ? glyphOf(node.id) : null;
  const badge = prefs['review.labels'] && nodeGlyph && node?.uci ? { square: node.uci.slice(2, 4), mark: nodeGlyph.cls, open: nodeGlyph.open } : null;

  const previewLine = useCallback((run: BoundRun | null) => setPreview(run ? { fromFen: run.fromFen, uci: run.uci } : null), []);
  const previewUci = useCallback((uci: string[] | null) => setPreview(uci && posFen ? { fromFen: posFen, uci } : null), [posFen]);

  const g0 = data?.game;
  usePageBar(g0 ? `${g0.oppName ?? 'Opponent'} ${g0.oppRating}` : null, g0 ? [RESULT_WORD[g0.result] ?? 'Draw', g0.timeClass, dayOf(g0.endTime)].filter(Boolean).join(', ') : null);

  if (loadErr && !data) {
    return (
      <Page>
        <EmptyState title="This game could not be opened" body={<span role="alert">{loadErr.text}</span>}
          action={<div className="ui-row">{loadErr.retry && <Button onClick={() => setReloads((n) => n + 1)}>Try again</Button>}<ButtonLink variant="plain" to="/games">Back to my games</ButtonLink></div>} />
      </Page>
    );
  }
  if (!data) return <Page><Spinner label="Loading the game" /></Page>;

  const g = data.game;

  if (!parsed || !tree || !node) {
    return <Page><EmptyState title="This game has no moves" body={g.url ? <a href={g.url} target="_blank" rel="noreferrer">See it on chess.com</a> : undefined} /></Page>;
  }

  const analysing = !g.analyzed && (!analysis || analysis.status === 'running');

  const candidates = data.provisional ? data.keyMoments.moments : moments;
  const percent = Math.round((analysis?.share ?? 0) * 100);
  const tabOptions = momentsNew && candidates.length ? TAB_OPTIONS.map((o) => (o.value === 'moments' ? {
    ...o, label: <span className="rv-tab-new">Moments ({candidates.length})<span className="rv-new-dot" aria-label="new" /></span>,
  } : o)) : TAB_OPTIONS;
  const timelineInput = {
    series: data.series, evals: evalRows, rating: his, sans: parsed.sans, startFen: parsed.startFen, userColor: userSide,
    clocks: data.clocks, errors: errorMarks(data.moves ?? [], settled, userSide, parsed.startFen), keyMoments: candidates,
  };

  const quick: QuickFacts | null = gp !== null && gp > 0 ? (() => {
    const pc = classByPly.get(gp);
    const prov = provisional?.get(gp);
    const mine = (gp % 2 === 1) === (parsed.startFen.split(' ')[1] !== 'b') ? userSide === 'w' : userSide === 'b';
    const hisBefore = data.series[gp - 1] ?? null;
    const hisAfter = data.series[gp] ?? null;
    const flipEs = (x: number | null) => (x === null ? null : mine ? x : 1 - x);
    const bestSan = pc && !pc.isBest && pc.bestUci ? sanOf(parsed.positions[gp - 1], pc.bestUci) : null;
    return {
      label: moveLabel(gp, parsed.sans[gp - 1], parsed.startFen), cls: pc?.cls ?? prov?.cls ?? null, mine,
      esBefore: flipEs(hisBefore), esAfter: flipEs(hisAfter),
      best: bestSan ? moveLabel(gp, bestSan, parsed.startFen) : null,
      gift: pc?.gift ?? null,
    };
  })() : null;
  const slot = gp !== null ? cards[gp] : undefined;

  const lineBar = view.kind === 'line' ? (
    <div className="rv-linebar" role="status">
      <span className="mono rv-line-text">{moveName(view.run.text)}</span>
      <span className="rv-line-pos">{view.step} of {view.run.uci.length}</span>
      <Button variant="plain" size="sm" onClick={() => go(ply)}>Back to the game</Button>
    </div>
  ) : played && lineShown ? (

    <div className="rv-linebar" role="status">
      <span className="mono rv-line-text">{moveName(played.text)}</span>
      <span className="rv-line-pos">{played.ids.indexOf(currentId) + 1} of {played.ids.length}</span>
      {played.playing && <Button variant="quiet" size="sm" onClick={stopLine}>Stop</Button>}
      <Button variant="plain" size="sm" onClick={backToGame}>Back to the game</Button>
    </div>
  ) : null;

  const atStart = view.kind === 'game' && node.id === tree.root;
  const atEnd = view.kind === 'game' && !nextOf(tree, node.id);

  const canBack = view.kind === 'line' ? view.step > 0 : !atStart;
  const canFwd = view.kind === 'line' ? view.step < view.run.uci.length : !atEnd;
  const controls = (
    <>
      <StepBar
        nav={{
          canBack, canNext: canFwd,
          go: (to) => {
            if (to === 'first') go(0);
            else if (to === 'back') stepBy(-1);
            else if (to === 'next') stepBy(1);
            else if (inVariation) goNode(lineEnd(tree, node.id));
            else go(maxPly);
          },
        }}
        onFlip={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
      />
      <span className="fill" />

      <Button variant="quiet" size="sm" className="rv-threats" aria-pressed={toggles.threats} disabled={overlaysHidden}
        title={overlaysHidden ? HIDDEN_TEXT : 'Arrows: what the other side would play next, and pins. A ring: a man that can be won.'}
        onClick={() => setPrefs({ 'review.threats': !toggles.threats })}>Threats</Button>
    </>
  );

  const evalBar = prefs['review.evalBar'] && (
    <EvalBar reading={bar} source={barSource} orientation={orientation} horizontal={phone} hidden={overlaysHidden ? HIDDEN_TEXT : null} />
  );

  const momentButtons = (
    <MomentButtons state={momentState} tryView={tryView && moment && tryView.ply === moment.ply ? tryView : null}
      onTry={onTry} onRetry={onRetry} onShow={onShow} onAsk={onAsk} />
  );

  const momentsPanel = data.provisional ? (
    <div className="rv-preview-moments">
      <p className="ui-muted">What the analysis found so far. It can still add or change key moments.</p>
      {candidates.map(m => <Button variant="plain" key={m.ply} onClick={() => go(m.ply-1)}>
        {moveName(moveLabel(m.ply, m.san, parsed.startFen))}, {Math.round(m.drop * 100)} points of expected score lost
      </Button>)}
    </div>
  ) : !g.analyzed ? (
    <p className="ui-muted rv-start">Key moments come from the engine analysis{analysing ? ': they appear when it finishes.' : '.'}</p>
  ) : (
    <KeyMoments
      moments={moments}
      verified={verified}
      waiting={recheckWait}
      current={current}
      states={states}
      tryView={tryView}
      card={moment ? cards[moment.ply]?.card ?? null : null}
      cardLoading={moment ? !!cards[moment.ply]?.loading : false}
      cardError={moment ? cards[moment.ply]?.error ?? null : null}
      reviewed={reviewed}
      drills={data.drills !== false}
      labelOf={(p) => classByPly.get(p)?.cls ?? null}
      buttons={phone ? null : momentButtons}
      chip={chip}
      onSelect={selectMoment}
      onPlay={playLine}
      onPreview={previewLine}
      onMarkReviewed={markReviewed}
    />
  );

  const verdictCard = inVariation ? (
    <div className="rv-vcard" data-testid="verdict" role="status">
      {verdict ? (
        <p className={`rv-verdict-text mc-${verdict.cls}`}>
          <MoveMark name={verdict.cls} />
          <span>{moveName(verdictText(verdict))}</span>
        </p>
      ) : (
        <p className="rv-verdict-text ui-muted">{live.status === 'off' ? `${moveName(nodeLabel(node))}: the engine is off` : `Checking ${moveName(nodeLabel(node))} with the live engine`}</p>
      )}
      <div className="rv-vcard-foot">
        <span className="ecard-src">{variationMoveNote(moveName(nodeLabel(node)), mineIds.has(node.id))}{verdict ? ', by the live engine' : ''}</span>
        {!lineShown && <Button variant="plain" size="sm" onClick={backToGame}>Back to the game</Button>}
      </div>
    </div>
  ) : null;

  const movesPanel = (
    <div className="rv-moves">
      <EngineLines
        snap={liveSnap}
        count={prefs['review.lines']}
        fen={posFen}
        status={live.status}
        error={live.error}
        hidden={overlaysHidden ? (locked ? LOCKED_LINES_TEXT : 'Engine lines are hidden until you try or ask.') : resting ? `Engine lines come when the game is analysed${phone && percent ? `, ${percent}% done` : ''}.` : null}
        onPlay={playUci}
        onPreview={previewUci}
        onResume={live.resume}
        extra={locked && overlaysHidden && tab !== 'moments' ? (
          <Button variant="quiet" size="sm" onClick={() => selectMoment(Math.max(0, moments.indexOf(locked)))}>Open the key moment</Button>
        ) : undefined}
      />

      {inVariation ? (phone ? null : verdictCard) : quick ? (
        <EngineCard
          card={slot?.card ?? null}
          quick={quick}
          loading={!!slot?.loading}
          error={slot?.error ?? null}
          chip={chip}
          onPlay={playLine}
          onPreview={previewLine}
          onCheck={g.analyzed ? () => loadCard(gp!) : undefined}
        />
      ) : <p className="ui-muted rv-start">The starting position. {phone ? 'Tap a move' : 'Step with the arrow keys, click a move'}, or play one on the board.</p>}
    </div>
  );
  const labelled = (data.moves ?? []).map((m) => ({
    ...m, mine: parsed.positions[m.ply - 1]?.split(' ')[1] === userSide, label: moveLabel(m.ply, parsed.sans[m.ply - 1], parsed.startFen),
  }));
  const summaryPanel = (
    <Summary report={data.report} moves={labelled} activePly={gp} onJump={go} analyzed={!!g.analyzed} analysing={analysing} provisional={!!data.provisional}
      oppName={g.oppName ?? 'Opponent'} reviewed={reviewed} onMarkReviewed={markReviewed} gameUrl={g.url} boardUrl={`/games/board?game=${id}&ply=${ply}`} />
  );

  const coachFocus = moment && (view.kind === 'try' || (!inVariation && ply === moment.ply - 1)) ? moment.ply : ply > 0 ? ply : null;
  const coachPanel = (
    <CoachPanel
      gameId={id}
      focusPly={coachFocus}
      about={coachFocus ? moveLabel(coachFocus, parsed.sans[coachFocus - 1] ?? '', parsed.startFen) : null}
      line={coachLine}
      moments={moments}
      chip={chip}
      nameMove={nameMove}
      pending={pending}
      onPendingSent={pendingSent}
      active={tab === 'coach'}
      onPlay={playLine}
      onPreview={previewLine}
    />
  );

  const status: HeaderStatus | null = g.analyzed && !data.provisional ? null
    : analysis?.status === 'error' ? { text: `Not finished. ${analysis.error ?? 'The analysis failed.'}`, onRetry: () => startAnalysis(id) }
      : { text: analysis?.total ? `Checking the moves, ${percent}%` : 'Starting the analysis', share: analysis?.share ?? 0 };
  const header = (
    <Header report={data.report} oppName={g.oppName ?? 'Opponent'} userColor={g.color} analyzed={!!g.analyzed} analysing={analysing} status={status} updating={refining} />
  );

  const headFirst = !phone || analysis?.status === 'error';
  const lastMoment = current >= moments.length - 1;
  const hasMoments = moments.length > 0 && !data.provisional;

  const answeredHere = !!(momentState?.found || momentState?.shown);
  return (
    <TrainerLayout
      className="rv"
      flatEval={phone}
      evalBar={evalBar}
      board={
        <div className={`rv-board${anim === 'good' ? ' flash-good' : anim === 'bad' ? ' shake-bad' : ''}`}>
          <Board
            fen={boardFen}
            orientation={orientation}
            lastMove={boardLast}
            movableColor={view.kind === 'try'
              ? (tryView?.status === 'ready' ? g.color : 'none')
              : view.kind === 'game' && !preview ? (boardFen.split(' ')[1] === 'b' ? 'black' : 'white') : 'none'}
            onMove={onBoardMove}
            badge={badge}
            overlays={overlays}
          />
        </div>
      }
      strip={controls}
      actions={hasMoments ? <>
        {phone && tab === 'moments' ? momentButtons
          : <Button variant="plain" className={phone ? undefined : 'end'} disabled={current <= 0} onClick={() => selectMoment(current - 1)}>{phone ? 'Previous' : 'Previous moment'}</Button>}
        {lastMoment && finished && nextStep
          ? <ButtonLink variant={answeredHere ? 'main' : 'plain'} className="phone-end km-next" to={nextStep.to}>{phone ? 'Next' : nextStep.label}</ButtonLink>
          : <Button variant={answeredHere ? 'main' : 'plain'} className="phone-end" data-act="next" disabled={lastMoment} onClick={() => selectMoment(current + 1)}>{phone ? 'Next' : 'Next moment'}</Button>}
      </> : finished && nextStep ? <ButtonLink className="end km-next" to={nextStep.to}>{nextStep.label}</ButtonLink> : undefined}
    >
      {!phone && g.analyzed && !data.provisional && <BarActions>
        {reviewed ? <span className="ui-muted">Reviewed</span> : <Button variant="quiet" onClick={markReviewed}>Mark reviewed</Button>}
      </BarActions>}
      <div className="rv-right">
        {headFirst && header}
        {phone && <>{lineBar}{verdictCard}</>}
        <Segmented value={tab} options={tabOptions} onChange={(t) => { setTab(t); if (t === 'moments') setMomentsNew(false); if (t === 'moments' && moment && view.kind === 'game') selectMoment(current); }} label="Review panels" />
        {!headFirst && tab === 'summary' && header}
        <div className={`rv-panel tab-${tab}`}>
          <div className="rv-pane rv-pane-moments" data-pane="moments" hidden={tab !== 'moments'}>{momentsPanel}</div>
          <div className="rv-pane" data-pane="moves" hidden={tab !== 'moves'}>{movesPanel}</div>

          <div className="rv-list" hidden={tab !== 'moments' && tab !== 'moves'}>
            <MoveList tree={tree} current={currentId} onGo={goFromList} glyphOf={glyphOf} onDelete={deleteVar} active={tab === 'moments' || tab === 'moves'} />
          </div>
          <div className="rv-pane rv-pane-summary" data-pane="summary" hidden={tab !== 'summary'}>{summaryPanel}</div>
          <div className="rv-pane rv-pane-coach" data-pane="coach" hidden={tab !== 'coach'}>{coachPanel}</div>
        </div>

        {!phone && lineBar}
        <Timeline input={timelineInput} index={view.kind === 'try' ? Math.max(0, view.ply - 1) : ply} onSeek={go} compact={phone} />
        {!headFirst && tab !== 'summary' && header}
      </div>
    </TrainerLayout>
  );
}
