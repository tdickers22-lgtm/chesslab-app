import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Chess } from 'chess.js';
import Board from '../components/Board';
import EvalBar from '../components/EvalBar';
import EngineLines from '../components/EngineLines';
import MoveList, { type MoveGlyph } from '../components/MoveList';
import { usePhone } from '../lib/usePhone';
import { Segmented } from '../ui/Tabs';
import Spinner from '../ui/Spinner';
import {
  getCard, getMoments, getReview, getThreats, markReviewed as postReviewed, moveLabel,
  prioritizeMissed, recheckMove, type EngineCard as Card, type KeyMoment, type ReviewPayload,
} from '../lib/reviewApi';
import { gameOfPgn, type BoundRun, type ChipContext } from '../lib/lineChips';
import {
  lineArrows, overlayFacts, overlayShapes, threatMoves,
  type OverlayShape, type OverlayToggles as Toggles, type ThreatMark,
} from '../lib/overlays';
import { neededHelp, plainMoment, redoAt, type Redone } from '../lib/redo';
import { useRedo } from '../lib/useRedo';
import { afterReview, getToday } from '../lib/todayApi';
import {
  addLine, addMove, branchPoint, deleteVariation, findByFen, gameNodeId, gamePly, lineEnd, nextOf, pathTo,
  treeFromGame, type MoveTree,
} from '../lib/moveTree';
import { useLiveEngine } from '../lib/useLiveEngine';
import { errorMarks } from '../lib/timeline';
import { linesAsked, liveBarReading, liveCache, storedReading, STORED_DEPTH_CLASS, liveSourceText } from '../lib/liveEngine';
import { liveVerdict, provisionalClasses, questions, verdictText, type Verdict } from '../lib/verdict';
import { streamAnalysis, type AnalyzeProgress } from '../lib/analyzeStream';
import { namedMove, type NamedMove } from '../../../shared/chess/namedMove';
import Redo, { RedoButtons } from './review/Redo';
import {
  autoplayNext, canRedo, lineBarShown, loadErrorText, lockedMoment, numberedLine, playbackIntact, variationMoveNote, type PlayedLine,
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

type Tab = 'moves' | 'summary' | 'coach';
type View =
  | { kind: 'game' }

  | { kind: 'line'; run: BoundRun; step: number; playing: boolean };

interface Played extends PlayedLine {
  ids: string[];
  text: string;
}

interface Preview { fromFen: string; uci: string[] }

interface CardSlot { card: Card | null; loading: boolean; error: string | null }

const TAB_OPTIONS: ReadonlyArray<{ value: Tab; label: ReactNode }> = [
  { value: 'moves', label: 'Moves' },
  { value: 'summary', label: 'Summary' },
  { value: 'coach', label: 'Coach' },
];
const LINE_STEP_MS = 650;
const THREAT_DWELL_MS = 450;
const MOMENT_POLL_MS = 15_000;

const MOMENT_POLLS = 60;
const HIDDEN_TEXT = 'Hidden until you have retried this move';
const NO_IDS: ReadonlySet<string> = new Set();
const NO_DEEDS: Readonly<Record<number, Redone>> = {};

function sanOf(fen: string, uci: string): string | null {
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch { return null; }
}

const RESULT_WORD: Record<string, string> = { win: 'Won', loss: 'Lost', abandoned: 'Unfinished' };
const dayOf = (sec: number | null) => (sec ? new Date(sec * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

const nodeLabel = (n: { moveNo: number; mover: 'w' | 'b' | null; san: string | null }) => `${n.moveNo}${n.mover === 'b' ? '...' : '.'}${n.san ?? ''}`;

export default function GameReview() {
  const { id = '' } = useParams();

  const [query] = useSearchParams(), plyAsked = useRef<number | null>(null);
  plyAsked.current = /^\d{1,3}$/.test(query.get('ply') ?? '') ? Number(query.get('ply')) : null;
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
  const [tab, setTab] = useState<Tab>('moves');
  const [view, setView] = useState<View>({ kind: 'game' });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [moments, setMoments] = useState<KeyMoment[]>([]);
  const [verified, setVerified] = useState(false);
  const [cards, setCards] = useState<Record<number, CardSlot>>({});
  const [threats, setThreats] = useState<Record<string, ThreatMark[]>>({});
  const [pending, setPending] = useState<PendingAsk | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [nextStep, setNextStep] = useState<{ label: string; to: string } | null>(null);
  const markingRef = useRef(false);
  const cardReq = useRef<Set<number>>(new Set());
  const analysisAbort = useRef<AbortController | null>(null);
  const idRef = useRef(id);
  idRef.current = id;
  const round = useRedo(id, data?.game.userRating ?? null);
  const { start: startRound, list: listRound, reset: resetRound } = round;

  const takeMoments = useCallback((list: KeyMoment[], isVerified: boolean) => {
    setMoments(list);
    setVerified(isVerified);
    listRound(list);
  }, [listRound]);

  const adopt = useCallback((d: ReviewPayload, first: boolean) => {
    setData(d);
    const ms = d.keyMoments?.moments ?? [];
    takeMoments(ms, !!d.keyMoments?.verified);
    if (!first) return;
    setOrientation(bottomSide(d.game.color));
    setReviewed(!!d.reviewed);
    if (plyAsked.current !== null) { setNodeId(gameNodeId(Math.min(plyAsked.current, d.game.plyCount))); return; }
    if (openAt.current === 'end') setNodeId(gameNodeId(d.game.plyCount));
    if (openAt.current === 'moment' && ms.length && !d.reviewed && d.game.analyzed) startRound(ms);
  }, [takeMoments, startRound]);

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
        else adopt(s.payload, false);
      }
    }, ac.signal);
  }, [adopt]);

  useEffect(() => {
    let dead = false;
    setData(null); setLoadErr(null); setNodeId('g0'); setEdited(null); setPlayed(null); setView({ kind: 'game' }); setPreview(null);
    setCards({}); setThreats({}); setPending(null); setReviewed(false); setNextStep(null); setAnalysis(null);
    setRefining(false); setMoments([]); setVerified(false); setTab('moves'); resetRound();
    cardReq.current = new Set();
    markingRef.current = false;
    getReview(id)
      .then((d) => {
        if (dead) return;
        adopt(d, true);
        if (!d.game.analyzed) startAnalysis(id);
        else if (d.outdated) startAnalysis(id, true);
      })
      .catch((e) => { if (!dead) setLoadErr(loadErrorText(e)); });
    return () => { dead = true; analysisAbort.current?.abort(); analysisAbort.current = null; };
  }, [id, adopt, startAnalysis, resetRound, reloads]);

  const analysedNow = !!data?.game.analyzed;
  useEffect(() => {
    if (!analysedNow || verified) return;
    let n = 0;
    const t = window.setInterval(() => {
      if (document.hidden) return;
      n++;
      getMoments(id).then((km) => { if (km.verified) takeMoments(km.moments, true); }).catch(() => {});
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

  const goNode = useCallback((nid: string) => {
    setView({ kind: 'game' });
    setPreview(null);
    setPlayed((p) => (p && p.playing ? { ...p, playing: false } : p));
    setNodeId(nid);
  }, []);

  const go = useCallback((p: number) => {
    goNode(gameNodeId(Math.max(0, Math.min(maxPly, p))));
  }, [maxPly, goNode]);

  const toTop = useCallback(() => { if (phone) document.querySelector('main')?.scrollTo(0, 0); }, [phone]);

  const weak = useMemo<KeyMoment[]>(() => {
    if (!data?.game.analyzed || data.provisional || !parsed) return [];
    return (data.moves ?? []).flatMap((m) => {
      const before = parsed.positions[m.ply - 1], after = parsed.positions[m.ply];
      if (!before || !after || before.split(' ')[1] !== userSide || !canRedo(m.cls)) return [];
      return [plainMoment(m, {
        fenBefore: before, fenAfter: after, san: parsed.sans[m.ply - 1], bestSan: m.bestUci ? sanOf(before, m.bestUci) : null,
        esBefore: data.series[m.ply - 1] ?? null, esAfter: data.series[m.ply] ?? null,
      })];
    });
  }, [data, parsed, userSide]);

  const toRetry = moments.length ? moments : verified ? weak : moments;
  const what = moments.length ? 'key move' : 'small slip', whats = toRetry.length === 1 ? what : `${toRetry.length} ${what}s`;

  const roundState = round.state, roundDone = roundState?.stage === 'done';
  const waiting = !!roundState && !roundDone && !roundState.single;
  const openRound = useCallback(() => {
    if (waiting) round.resume();
    else startRound(toRetry);
    setPlayed(null);
    setPreview(null);
    toTop();
  }, [waiting, round, startRound, toRetry, toTop]);

  const leaveRound = useCallback((to: number) => { round.close(); setTab('moves'); go(to); toTop(); }, [round, go, toTop]);

  const markReviewed = useCallback(() => {
    if (!id || markingRef.current) return;
    markingRef.current = true;
    postReviewed(id).then(() => setReviewed(true)).catch(() => { markingRef.current = false; });
  }, [id]);

  const sentRef = useRef<Redone | null>(null);
  const help = roundState && !roundState.single ? neededHelp(roundState) : [];
  const sendHelp = useCallback((plies: number[]) => {
    const last = plies.length ? roundState?.by[plies[plies.length - 1]] ?? null : null;
    if (!last || sentRef.current === last || data?.drills === false) return;
    sentRef.current = last;
    prioritizeMissed(id, plies).catch(() => { sentRef.current = null; });
  }, [id, roundState, data?.drills]);
  const wholeRound = roundDone && !roundState!.single;
  const nothing = !!data?.game.analyzed && !data.provisional && verified && !moments.length;

  const roundNext = toRetry.length > 0 && !!data?.game.analyzed && !data.provisional && !wholeRound;
  const seenEnd = nothing && maxPly > 0 && gp === maxPly;
  useEffect(() => {
    if (!reviewed && (wholeRound || seenEnd)) markReviewed();
    if (wholeRound) sendHelp(help);
  }, [wholeRound, seenEnd, reviewed, markReviewed, sendHelp]);

  const finished = reviewed && (wholeRound || nothing);
  useEffect(() => {
    if (!finished || !id) return;
    let dead = false;
    getToday()
      .then((t) => { if (!dead) setNextStep(afterReview(t.next, id)); })
      .catch(() => { if (!dead) setNextStep(afterReview(null, id)); });
    return () => { dead = true; };
  }, [finished, id]);
  const leaveRef = useRef<() => void>(() => {});
  leaveRef.current = () => { if (help.length) sendHelp(help); };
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

  const askWhy = useCallback(() => {
    const m = round.moment;
    if (!m || !parsed) return;
    const label = moveLabel(m.ply, m.san, parsed.startFen);
    round.close();
    goNode(gameNodeId(m.ply));
    setTab('coach');
    setPending({ question: m.kind === 'missed' ? `What did I miss with ${label}?` : `Why was ${label} bad?`, nonce: Date.now(), ply: m.ply });
  }, [round, parsed, goNode]);

  const pendingSent = useCallback((nonce: number) => {
    setPending((p) => (p && p.nonce === nonce ? null : p));
  }, []);

  const lookAt = useCallback(() => {
    const m = round.moment;
    if (!m || !tree) return;
    const from = gameNodeId(Math.max(0, m.ply - 1));
    const r = roundState?.tried ? addMove(tree, from, roundState.tried.uci) : null;
    round.close();
    setTab('moves');
    if (r?.id && !r.tree.nodes[r.id]?.game) setTree(r.tree, [r.id]);
    goNode(r?.id ?? from);
    toTop();
  }, [round, roundState, tree, setTree, goNode, toTop]);

  const nodeFen = node?.fen ?? '';
  const lineFen = view.kind === 'line' ? (view.step === 0 ? view.run.fromFen : view.run.fens[view.step - 1]) : null;

  const posFen = lineFen ?? nodeFen;

  const locked = prefs['review.hideBest'] ? lockedMoment(moments, roundState?.by ?? NO_DEEDS, { fen: posFen || null, gamePly: view.kind === 'game' ? gp : null }) : null;
  const overlaysHidden = round.open || !!locked;
  const boardFen = preview ? preview.fromFen : posFen;
  const boardLast: [string, string] | undefined = preview && preview.fromFen !== posFen ? undefined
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

  const [again, setAgain] = useState<ReadonlySet<number>>(new Set());
  const askedAgain = useRef(new Set<string>());
  const lookAgain = useCallback((p: number) => {
    askedAgain.current.add(`${id}|${p}`);
    setAgain((s) => new Set([...s, p]));
    return recheckMove(id, p).then((d) => { if (idRef.current === id) adopt(d, false); }).catch(() => {})
      .finally(() => setAgain((s) => new Set([...s].filter((x) => x !== p))));
  }, [id, adopt]);
  const doubted = useMemo(() => {
    if (!parsed || !data?.game.analyzed || data.provisional || data.outdated || refining || round.open) return null;
    const lines = linesAsked(prefs['review.lines']), at = (i: number) => (parsed.positions[i] ? liveCache.get(parsed.positions[i], lines)?.snap : null);

    return [ply, ply + 1].find((p) => {
      const m = classByPly.get(p);
      return !!m && !askedAgain.current.has(`${id}|${p}`)
        && questions(m.cls, at(p - 1), at(p), { uci: parsed.ucis[p - 1], san: parsed.sans[p - 1] }, ratings[parsed.positions[p - 1].split(' ')[1] === 'b' ? 'b' : 'w'], m.cpBefore);
    }) ?? null;

  }, [id, parsed, data, refining, round.open, ply, classByPly, ratings, prefs['review.lines'], live.rev]);
  useEffect(() => { if (doubted !== null) void lookAgain(doubted); }, [doubted, lookAgain]);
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
      return c ? { cls: c, label: CLASS_META[c].label, open: again.has(n.ply) || c !== 'book' && (settled ? !settled.has(n.ply) : !classByPly.has(n.ply)) } : null;
    }
    const v = verdictOf(nid);
    return v ? { cls: v.cls, label: CLASS_META[v.cls].label } : null;
  }, [tree, classByPly, provisional, settled, verdictOf, again]);

  const showBoard = useCallback(() => {
    if (!phone) return;
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.querySelector('.rv')?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  }, [phone]);

  const playLine = useCallback((run: BoundRun) => {
    setPreview(null);
    if (!tree) return;
    const from = findByFen(tree, run.fromFen, [...pathTo(tree, currentId)].reverse());
    if (!from) { setPlayed(null); setView({ kind: 'line', run, step: 0, playing: true }); return; }
    const { tree: t2, ids } = addLine(tree, from, run.uci);
    if (!ids.length) return;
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
    if (view.kind !== 'game' || !tree || !node) return;
    const r = addMove(tree, node.id, from + to + (promotion ?? ''));
    if (!r.id) return;
    const added = !r.tree.nodes[r.id]?.game;
    if (r.created || (added && !mineIds.has(r.id))) setTree(r.tree, added ? [r.id] : []);
    setPreview(null);
    setPlayed((p) => (p && p.playing ? { ...p, playing: false } : p));
    setNodeId(r.id);
  }, [view.kind, tree, node, mineIds, setTree]);

  const deleteVar = useCallback((start: string) => {
    if (!tree) return;
    const r = deleteVariation(tree, start);
    if (!r.parent) return;
    setTree(r.tree);

    if (played && !playbackIntact(r.tree, played)) setPlayed(null);
    if (!r.tree.nodes[nodeId]) setNodeId(r.parent);
  }, [tree, nodeId, played, setTree]);

  const lineShown = !!tree && lineBarShown(tree, played, currentId);

  const backToGame = useCallback(() => {
    if (view.kind === 'line') { go(ply); return; }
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

  const stepBy = useCallback((d: -1 | 1, held = false) => {
    if (view.kind === 'line') {
      setView({ ...view, playing: false, step: Math.max(0, Math.min(view.run.uci.length, view.step + d)) });
      return;
    }
    setPlayed((p) => (p && p.playing ? { ...p, playing: false } : p));
    if (!tree || !node) return;
    const to = d < 0 ? node.parent : nextOf(tree, node.id);
    if (to) goNode(to);
    else if (d > 0 && !held && roundNext && node.game) openRound();
  }, [view, tree, node, goNode, roundNext, openRound]);

  const goFromList = useCallback((nid: string) => { goNode(nid); showBoard(); }, [goNode, showBoard]);

  const [first, setFirst] = useState<[string, string, string | undefined] | null>(null);

  const startHere = useCallback((from: string, to: string, promotion?: string) => {
    if (!locked) return;
    setPlayed(null);
    startRound([...moments.filter((m) => m.ply >= locked.ply), ...moments.filter((m) => m.ply < locked.ply)]);
    setFirst([from, to, promotion]);
  }, [locked, moments, startRound]);

  useEffect(() => {
    if (!first || !round.open || !round.moment) return;
    setFirst(null);
    round.play(...first);
  }, [first, round]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (round.open) {

        const act = e.key === 'Escape' ? 'leave' : e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight' ? (roundState?.stage === 'wrong' ? 'again' : roundState?.stage === 'right' ? 'next' : null) : null;
        if (e.key === 'f' || e.key === 'F') setOrientation((o) => (o === 'white' ? 'black' : 'white'));
        if (!act || e.repeat || (t?.tagName === 'BUTTON' && (e.key === 'Enter' || e.key === ' '))) return;
        e.preventDefault();
        if (act === 'again') round.again(); else if (act === 'next' && !roundState?.single) round.next(); else leaveRound(round.moment ? round.moment.ply : ply);
        return;
      }
      switch (e.key) {
        case 'ArrowLeft': e.preventDefault(); stepBy(-1); break;
        case 'ArrowRight': e.preventDefault(); stepBy(1, e.repeat); break;
        case 'ArrowUp': case 'ArrowDown': {
          const to = e.key === 'ArrowDown' ? moments.find((m) => m.ply > ply) : [...moments].reverse().find((m) => m.ply < ply);
          if (moments.length) { e.preventDefault(); if (to) go(to.ply); }
          break;
        }
        case 'Home': e.preventDefault(); go(0); break;
        case 'End': e.preventDefault(); if (tree && node && inVariation) goNode(lineEnd(tree, node.id)); else go(maxPly); break;
        case 'Escape': if (view.kind !== 'game' || inVariation || preview || lineShown) { e.preventDefault(); backToGame(); } break;
        case 'f': case 'F': setOrientation((o) => (o === 'white' ? 'black' : 'white')); break;
        default:
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, lineShown, stepBy, tree, node, go, goNode, maxPly, moments, ply, inVariation, preview, backToGame, round, roundState?.stage, leaveRound]);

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
    return overlayShapes(facts, toggles, threats[posFen] ?? []);
  }, [preview, view.kind, overlaysHidden, facts, toggles, threats, posFen]);

  const nodeGlyph = view.kind === 'game' && !preview && node && node.uci ? glyphOf(node.id) : null;
  const badge = prefs['review.labels'] && nodeGlyph && node?.uci ? { square: node.uci.slice(2, 4), mark: nodeGlyph.cls, open: nodeGlyph.open } : null;

  const previewLine = useCallback((run: BoundRun | null) => setPreview(run ? { fromFen: run.fromFen, uci: run.uci } : null), []);
  const previewUci = useCallback((uci: string[] | null) => setPreview(uci && posFen ? { fromFen: posFen, uci } : null), [posFen]);

  const g0 = data?.game;
  usePageBar(g0 ? `${g0.oppName ?? 'Opponent'} ${g0.oppRating}` : null, g0 ? [RESULT_WORD[g0.result] ?? 'Draw', g0.timeClass === 'coach' ? 'spar' : g0.timeClass, dayOf(g0.endTime)].filter(Boolean).join(', ') : null);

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

    const deep = mine ? moments.find((m) => m.ply === gp) : undefined;
    const bestSan = pc && !pc.isBest && pc.bestUci ? sanOf(parsed.positions[gp - 1], pc.bestUci) : null;
    return {
      label: moveLabel(gp, parsed.sans[gp - 1], parsed.startFen), cls: pc?.cls ?? prov?.cls ?? null, mine,
      esBefore: deep?.esBefore ?? flipEs(hisBefore), esAfter: deep?.esAfter ?? flipEs(hisAfter),
      best: bestSan ? moveLabel(gp, bestSan, parsed.startFen) : null,
      gift: pc?.gift ?? null,
    };
  })() : null;
  const slot = gp !== null ? cards[gp] : undefined;

  const retry: KeyMoment | null = quick?.mine ? moments.find((m) => m.ply === gp) ?? weak.find((m) => m.ply === gp) ?? null : null;
  const seenAll = roundNext && gp === maxPly;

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
  const canFwd = view.kind === 'line' ? view.step < view.run.uci.length : !atEnd || (roundNext && !inVariation);
  const flip = () => setOrientation((o) => (o === 'white' ? 'black' : 'white'));

  const controls = round.open ? <StepBar onFlip={flip} /> : (
    <>
      <StepBar
        nav={{
          canBack, canNext: canFwd,
          go: (to) => {
            if (to === 'first') go(0);
            else if (to === 'back') stepBy(-1);
            else if (to === 'next') stepBy(1);
            else if (inVariation) goNode(lineEnd(tree, node.id));
            else if (gp === maxPly) stepBy(1);
            else go(maxPly);
          },
        }}
        onFlip={flip}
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
        hidden={overlaysHidden ? 'There was a better move here. The engine lines come when you have retried it.' : resting ? `Engine lines come when the game is analysed${phone && percent ? `, ${percent}% done` : ''}.` : null}
        onPlay={playUci}
        onPreview={previewUci}
        onResume={live.resume}
      />
      {seenAll && !inVariation && <div className="rv-end" role="status"><b>That was the game.</b> Now retry your {whats}.</div>}

      {inVariation ? (phone ? null : verdictCard) : quick ? (
        <EngineCard
          card={slot?.card ?? null}
          quick={quick}
          loading={!!slot?.loading || (gp !== null && again.has(gp))}
          error={slot?.error ?? null}
          chip={chip}
          onPlay={playLine}
          onPreview={previewLine}
          onCheck={g.analyzed ? () => { setCards((c) => ({ ...c, [gp!]: { card: null, loading: true, error: null } })); void lookAgain(gp!).then(() => loadCard(gp!)); } : undefined}
          onRedo={retry && !again.has(gp!) ? () => startRound([retry], true) : undefined}
        />
      ) : <p className="ui-muted rv-start">The starting position. {phone ? 'Tap a move' : 'Step with the arrow keys, click a move'}, or play one on the board.</p>}
    </div>
  );
  const labelled = (data.moves ?? []).map((m) => ({
    ...m, mine: parsed.positions[m.ply - 1]?.split(' ')[1] === userSide, label: moveLabel(m.ply, parsed.sans[m.ply - 1], parsed.startFen),
  }));
  const summaryPanel = (
    <Summary report={data.report} moves={labelled} activePly={gp} onJump={go} analyzed={!!g.analyzed} analysing={analysing} provisional={!!data.provisional}
      oppName={g.oppName ?? 'Opponent'} reviewed={reviewed} onMarkReviewed={markReviewed} gameUrl={g.url} boardUrl={`/games/board?game=${id}&ply=${ply}`} gameId={id} />
  );

  const coachFocus = !inVariation && moments.some((m) => m.ply === ply + 1) ? ply + 1 : ply > 0 ? ply : null;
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
      active={tab === 'coach' && !round.open}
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
  const rb = round.open ? round.board : null;
  const at = roundState && !roundDone ? redoAt(roundState) : null;
  const onward = nextStep && <ButtonLink variant={roundNext ? 'plain' : 'main'} className="phone-end next-step" to={nextStep.to}>{nextStep.label}</ButtonLink>;
  return (
    <TrainerLayout
      className="rv"
      flatEval={phone}
      evalBar={evalBar}
      board={
        <div className={`rv-board${rb && round.anim === 'good' ? ' flash-good' : rb && round.anim === 'bad' ? ' shake-bad' : ''}`}>
          <Board
            fen={rb?.fen ?? boardFen}
            orientation={orientation}
            lastMove={rb ? rb.lastMove : boardLast}
            movableColor={round.open ? (rb?.canMove && roundState?.stage !== 'done' ? g.color : 'none')
              : view.kind === 'game' && !preview ? (boardFen.split(' ')[1] === 'b' ? 'black' : 'white') : 'none'}
            onMove={round.open ? round.play : locked ? startHere : onBoardMove}
            badge={rb ? rb.badge : badge}
            overlays={rb ? rb.overlays : overlays}
          />
        </div>
      }
      strip={controls}
      actions={round.open ? (
        <RedoButtons round={round} onLeave={() => leaveRound(round.moment?.ply ?? maxPly)} onAsk={askWhy} onLook={lookAt} last={onward} />
      ) : roundNext || roundDone ? <>
        {!roundNext && <Button variant="plain" onClick={() => startRound(toRetry)}>Retry them again</Button>}
        {roundNext && <Button className="phone-end end" data-act="round" onClick={openRound}>{at && waiting ? `Back to move ${at.at} of ${at.of}` : `Retry your ${whats}`}</Button>}
        {!roundNext && onward}
      </> : finished ? onward : undefined}
    >
      {!phone && !round.open && g.analyzed && !data.provisional && <BarActions>
        {reviewed ? <span className="ui-muted">Reviewed</span> : <Button variant="quiet" onClick={markReviewed}>Mark reviewed</Button>}
      </BarActions>}
      {round.open && <Redo round={round} labelOf={(p) => classByPly.get(p)?.cls ?? null} drills={data.drills !== false} onGo={leaveRound} />}
      <div className="rv-right" hidden={round.open}>
        {headFirst && header}
        {phone && <>{lineBar}{verdictCard}</>}
        <Segmented value={tab} options={TAB_OPTIONS} onChange={setTab} label="Review panels" />
        {!headFirst && tab === 'summary' && header}
        <div className={`rv-panel tab-${tab}`}>
          <div className="rv-pane" data-pane="moves" hidden={tab !== 'moves'}>{movesPanel}</div>
          <div className="rv-list" hidden={tab !== 'moves'}>
            <MoveList tree={tree} current={currentId} onGo={goFromList} glyphOf={glyphOf} onDelete={deleteVar} active={tab === 'moves' && !round.open} />
          </div>
          <div className="rv-pane rv-pane-summary" data-pane="summary" hidden={tab !== 'summary'}>{summaryPanel}</div>
          <div className="rv-pane rv-pane-coach" data-pane="coach" hidden={tab !== 'coach'}>{coachPanel}</div>
        </div>

        {!phone && lineBar}
        <Timeline input={timelineInput} index={ply} onSeek={go} compact={phone} />
        {!headFirst && tab !== 'summary' && header}
      </div>
    </TrainerLayout>
  );
}
