import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { Chess } from 'chess.js';
import Board from '../components/Board';
import CoachChat from '../components/CoachChat';
import EvalBar from '../components/EvalBar';
import EngineLines from '../components/EngineLines';
import MoveList, { type MoveGlyph } from '../components/MoveList';
import { usePhone } from '../lib/usePhone';
import { api } from '../lib/api';
import { lineArrows } from '../lib/overlays';
import type { BoundRun, ChipContext } from '../lib/lineChips';
import {
  addLine, addMove, createTree, deleteVariation, findByFen, lineEnd, nextOf, pathTo, treeFromGame, type MoveTree,
} from '../lib/moveTree';
import { useLiveEngine } from '../lib/useLiveEngine';
import { linesAsked, liveBarReading, liveCache, storedReading, STORED_DEPTH_CLASS, liveSourceText } from '../lib/liveEngine';
import { liveVerdict, verdictText } from '../lib/verdict';
import { loadErrorText } from '../lib/reviewRules';
import { CLASS_META } from './review/classMeta';
import type { MoveClass } from '../lib/reviewApi';
import { bottomSide, moveName, usePrefs } from '../lib/settings';
import { Button, ButtonLink } from '../ui/Button';
import { sparLink } from '../../../shared/spar';
import { usePageBar } from '../ui/Page';
import { toast } from '../ui/Toast';
import { boardKey, keepBoard, readBoard, restoreBoard, saveBoard, visitOf } from '../lib/savedBoard';
import StepBar, { ToMove } from '../ui/StepBar';
import { TrainerLayout } from '../ui/TrainerLayout';
import { MoveMark } from '../ui/MoveMark';
import './analysis.css';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

interface GamePayload {
  id: string; color: 'white' | 'black'; result: string; resultDetail: string;
  oppName: string | null; openingName: string | null; eco: string | null;
  userRating: number; oppRating: number; endTime: number; plyCount: number;
  pgn: string; evals: { ply: number; cp: number; bestMove: string }[];

  labels?: Record<number, MoveClass>;
}

export interface OverPuzzle {
  fen: string;

  line: string[];

  side: { at: number; moves: string[] } | null;

  at: number;
  orientation: 'white' | 'black';
  onBack: () => void;
  onNext: () => void;

  nextLabel?: string;

  backLabel?: string;
}

function openOver(o: OverPuzzle): { tree: MoveTree; at: string } {
  const base = treeFromGame(o.fen, o.line), saved = readBoard(boardKey(null, o.fen));
  const tree = saved ? restoreBoard(base, saved).tree : base;
  const from = o.side && tree.nodes[`g${o.side.at}`] ? `g${o.side.at}` : null;
  const r = o.side && from ? addLine(tree, from, o.side.moves) : { tree, ids: [] };
  const off = o.side ? o.at - o.side.at : 0;
  if (off > 0 && r.ids.length) return { tree: r.tree, at: r.ids[Math.min(off, r.ids.length) - 1] };
  return { tree: r.tree, at: r.tree.nodes[`g${o.at}`] ? `g${o.at}` : r.tree.root };
}

export default function Analysis({ over }: { over?: OverPuzzle } = {}) {
  const [address, setParams] = useSearchParams();

  const params = useMemo(() => (over ? new URLSearchParams() : address), [!!over, address]);
  const gameId = params.get('game');
  const plyParam = Number(params.get('ply'));
  const fenParam = params.get('fen');
  const startingOrientation = params.get('orientation') === 'black' ? 'black' : 'white';
  const linkedFen = useMemo(() => {
    if (!fenParam || gameId) return null;
    try { return new Chess(fenParam).fen(); } catch { return null; }
  }, [fenParam, gameId]);

  const location = useLocation();
  const visit = useMemo(() => visitOf(location.key, location.search), [location.key, location.search]);
  const phone = usePhone();
  const prefs = usePrefs();

  const [first] = useState(() => (over ? openOver(over) : null));
  const [tree, setTree] = useState<MoveTree>(() => first?.tree ?? createTree(linkedFen ?? START_FEN));
  const [currentId, setCurrentId] = useState(first?.at ?? tree.root);
  const [orientation, setOrientation] = useState<'white' | 'black'>(over?.orientation ?? startingOrientation);
  const [engineOn, setEngineOn] = useState(prefs['review.engine']);
  const [fenInput, setFenInput] = useState('');
  const [game, setGame] = useState<GamePayload | null>(null);
  const [loadError, setLoadError] = useState('');

  const [gameErr, setGameErr] = useState<{ text: string; retry: boolean } | null>(null);
  const [reloads, setReloads] = useState(0);

  const [copied, setCopied] = useState<'copied' | 'selected' | null>(null);
  const fenRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<{ fromFen: string; uci: string[] } | null>(null);

  const current = tree.nodes[currentId] ?? tree.nodes[tree.root];
  const currentFen = current.fen;
  const sideToMove: 'w' | 'b' = currentFen.split(' ')[1] === 'b' ? 'b' : 'w';

  const play = useCallback((fromId: string, ucis: string[]) => {
    const r = addLine(tree, fromId, ucis);
    if (!r.ids.length) return;
    setTree(r.tree);
    setCurrentId(r.ids[r.ids.length - 1]);
  }, [tree]);

  const onBoardMove = useCallback((from: string, to: string, promo?: string) => {
    const r = addMove(tree, currentId, from + to + (promo || ''));
    if (!r.id) return;
    if (r.created) setTree(r.tree);
    setCurrentId(r.id);
  }, [tree, currentId]);

  const goBack = useCallback(() => { if (current.parent) setCurrentId(current.parent); }, [current]);
  const goForward = useCallback(() => { const n = nextOf(tree, currentId); if (n) setCurrentId(n); }, [tree, currentId]);
  const goStart = useCallback(() => setCurrentId(tree.root), [tree]);
  const goEnd = useCallback(() => setCurrentId(lineEnd(tree, currentId)), [tree, currentId]);
  const flip = useCallback(() => setOrientation((o) => (o === 'white' ? 'black' : 'white')), []);

  const deleteFrom = useCallback((nid: string) => {
    const r = deleteVariation(tree, nid);
    if (!r.parent) return;
    setTree(r.tree);
    if (pathTo(tree, currentId).includes(nid)) setCurrentId(r.parent);
  }, [tree, currentId]);

  const keyRef = useRef<string | null>(over ? boardKey(null, over.fen) : null);
  const visitRef = useRef(visit);
  visitRef.current = visit;

  const openBoard = useCallback((key: string, base: MoveTree, at: string, side: 'white' | 'black') => {
    const saved = readBoard(key);
    const back = saved && (key === 'plain' || saved.visit === visitRef.current || saved.visit === '*');
    const r = saved ? restoreBoard(base, saved) : null;
    keyRef.current = key;
    setTree(r?.tree ?? base);
    setCurrentId(r && back ? r.at : at);
    setOrientation(saved && back ? (saved.black ? 'black' : 'white') : side);
  }, []);
  useEffect(() => {
    if (keyRef.current) keepBoard(keyRef.current, saveBoard(tree, currentId, orientation === 'black', visit));
  }, [tree, currentId, orientation, visit]);

  const resetBoard = useCallback((fen: string) => {
    setPreview(null);
    setCopied(null);
    setFenInput('');
    setGame(null);
    setGameErr(null);
    setLoadError('');
    keyRef.current = null;
    const t = createTree(fen);
    setTree(t);
    setCurrentId(t.root);
  }, []);

  useEffect(() => {
    if (gameId || over) return;
    const bad = !!fenParam && !linkedFen;
    resetBoard(linkedFen ?? START_FEN);
    if (bad) { setLoadError('That is not a legal position. The board shows the start of a game.'); return; }
    const base = createTree(linkedFen ?? START_FEN);
    openBoard(boardKey(null, linkedFen), base, base.root, startingOrientation);
  }, [fenParam, linkedFen, gameId, reloads, resetBoard, openBoard, startingOrientation]);

  const loadFen = useCallback((input: string) => {
    let fen: string;
    try { fen = new Chess(input.trim()).fen(); }
    catch { setLoadError('That is not a legal position. The board did not change.'); return; }
    const next = new URLSearchParams();
    if (fen !== START_FEN) next.set('fen', fen);
    if (orientation === 'black') next.set('orientation', 'black');

    const key = boardKey(null, fen === START_FEN ? null : fen);
    const before = keyRef.current && Object.keys(tree.nodes).length > 1 ? { key: keyRef.current, params: new URLSearchParams(params), board: saveBoard(tree, currentId, orientation === 'black', '*') } : null;
    const was = readBoard(key);
    keepBoard(key, null);
    setParams(next, { replace: true });
    resetBoard(fen);
    const base = createTree(fen);
    openBoard(key, base, base.root, orientation);
    if (before) toast('The board was cleared', () => {
      if (was && key !== before.key) keepBoard(key, was);
      keepBoard(before.key, before.board);
      keyRef.current = null;
      setParams(before.params, { replace: true });
      setReloads((n) => n + 1);
    });
  }, [orientation, resetBoard, openBoard, setParams, params, tree, currentId]);

  useEffect(() => {
    if (!gameId) { setGame(null); setGameErr(null); return; }
    let cancelled = false;
    resetBoard(START_FEN);
    api<GamePayload>(`/analysis/game/${encodeURIComponent(gameId)}`)
      .then((data) => {
        if (cancelled) return;

        let startFen = START_FEN;
        let ucis: string[] = [];
        try {
          const c = new Chess();
          c.loadPgn(data.pgn);
          const hist = c.history({ verbose: true });
          if (hist.length) startFen = hist[0].before;
          ucis = hist.map((h) => h.from + h.to + (h.promotion || ''));
        } catch {
          setGameErr({ text: 'Could not read the moves in this game.', retry: false });
          return;
        }
        setGame(data);
        const t = treeFromGame(startFen, ucis);

        const n = Number.isInteger(plyParam) && plyParam > 0 ? Math.min(plyParam, ucis.length) : 0;
        openBoard(boardKey(gameId, null), t, `g${n}`, bottomSide(data.color));
      })
      .catch((e) => { if (!cancelled) setGameErr(loadErrorText(e)); });
    return () => { cancelled = true; };
  }, [gameId, plyParam, reloads, resetBoard, openBoard]);

  const parentFen = (!current.game || over) && current.parent ? tree.nodes[current.parent]?.fen ?? null : null;
  const live = useLiveEngine(currentFen, { enabled: engineOn, multipv: linesAsked(prefs['review.lines']), prereq: parentFen });
  const snap = live.snap;
  const storedCp = game && current.game ? game.evals.find((e) => e.ply === current.ply + 1)?.cp : undefined;
  const liveDeep = !!snap && (!!snap.terminal || snap.depth >= STORED_DEPTH_CLASS);
  const useStored = storedCp !== undefined && (!liveDeep || !engineOn);
  const bar = useStored ? storedReading(storedCp) : engineOn ? liveBarReading(snap) : null;
  const barSource = useStored ? 'Game analysis' : liveSourceText(snap, live.status);

  const ratings = useMemo(() => (game ? (game.color === 'white' ? { w: game.userRating, b: game.oppRating } : { w: game.oppRating, b: game.userRating }) : null), [game]);
  const verdictOf = useCallback((nid: string) => {
    const n = tree.nodes[nid];

    if (!n || (n.game && !over) || !n.parent || !n.uci || !n.san) return null;
    return liveVerdict(liveCache.get(tree.nodes[n.parent].fen, linesAsked(prefs['review.lines']))?.snap, liveCache.get(n.fen, linesAsked(prefs['review.lines']))?.snap, { uci: n.uci, san: n.san }, ratings && n.mover ? ratings[n.mover] : null);
  }, [tree, live.rev, ratings, prefs['review.lines']]);
  const glyphOf = useCallback((nid: string): MoveGlyph | null => {
    const n = tree.nodes[nid];

    const cls = n?.game && !over ? game?.labels?.[n.ply] : verdictOf(nid)?.cls;
    return cls && CLASS_META[cls] ? { cls, label: CLASS_META[cls].label } : null;
  }, [verdictOf, tree, game]);
  const mark = glyphOf(currentId);
  const verdict = verdictOf(currentId);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || (e.target instanceof Element &&
        e.target.closest('input,textarea,select,[contenteditable="true"],[role="dialog"],[role="slider"]'))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); goBack(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); goForward(); }
      else if (e.key === 'ArrowUp' || e.key === 'Home') { e.preventDefault(); goStart(); }
      else if (e.key === 'ArrowDown' || e.key === 'End') { e.preventDefault(); goEnd(); }
      else if (!e.repeat && (e.key === 'f' || e.key === 'F')) flip();
      else if (over && !e.repeat && (e.key === 'Escape' || e.key === 'a')) { e.preventDefault(); over.onBack(); }
      else if (over && !e.repeat && e.key === 'n') { e.preventDefault(); over.onNext(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goBack, goForward, goStart, goEnd, flip, over]);

  const copyFen = useCallback(() => {
    const selectIt = () => {
      const el = fenRef.current;
      const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
      if (el?.textContent === currentFen && sel) { sel.selectAllChildren(el); setCopied('selected'); }
    };
    if (!navigator.clipboard?.writeText) { selectIt(); return; }
    navigator.clipboard.writeText(currentFen).then(() => {
      if (fenRef.current?.textContent === currentFen) setCopied('copied');
    }, selectIt);
  }, [currentFen]);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(null), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);

  const [coachOpen, setCoachOpen] = useState(false);
  const coachTarget = useMemo(() => ({ mode: 'position' as const, fen: currentFen }), [currentFen]);
  const coachChip = useMemo<ChipContext>(() => ({ positionFen: currentFen }), [currentFen]);
  const playRun = useCallback((run: BoundRun) => {
    setPreview(null);
    const from = findByFen(tree, run.fromFen, [...pathTo(tree, currentId)].reverse());
    if (from) play(from, run.uci);
  }, [tree, currentId, play]);
  useEffect(() => { setPreview(null); }, [currentFen, engineOn]);
  useEffect(() => { setCopied(null); }, [currentFen]);
  const overlays = preview && preview.fromFen === currentFen ? lineArrows(preview.uci) : undefined;

  const engineButton = <Button variant="plain" aria-pressed={engineOn} onClick={() => setEngineOn((v) => !v)}>{engineOn ? 'Engine off' : 'Engine on'}</Button>;
  const coachButton = <Button variant="plain" onClick={() => setCoachOpen((v) => !v)}>{coachOpen ? 'Close the Coach' : 'Ask the Coach'}</Button>;
  const takeBack = !current.game && current.parent;

  usePageBar(null, over ? 'analysis' : game ? `against ${game.oppName || 'your opponent'}${game.openingName ? `, ${game.openingName}` : ''}` : null);

  return (
    <TrainerLayout
      className="ab"
      flatEval={phone}
      evalBar={prefs['review.evalBar'] && <EvalBar reading={bar} source={barSource} orientation={orientation} horizontal={phone} />}
      board={
        <Board
          fen={currentFen}
          orientation={orientation}
          movableColor={sideToMove === 'w' ? 'white' : 'black'}
          onMove={onBoardMove}
          lastMove={current.uci ? [current.uci.slice(0, 2), current.uci.slice(2, 4)] : undefined}
          overlays={overlays}
          badge={prefs['review.labels'] && mark && current.uci ? { square: current.uci.slice(2, 4), mark: mark.cls } : null}
        />
      }
      strip={<>
        <StepBar
          nav={{ canBack: !!current.parent, canNext: !!current.children.length, go: (to) => ({ first: goStart, back: goBack, next: goForward, last: goEnd })[to]() }}
          onFlip={flip}
        />
        <span className="fill" />
        <ToMove side={sideToMove === 'w' ? 'white' : 'black'} />
      </>}
      actions={over ? <>
        <Button onClick={over.onBack}>{over.backLabel ?? 'Back to the puzzle'}</Button>
        {over.nextLabel && <Button variant="plain" className="end" onClick={over.onNext}>{over.nextLabel}</Button>}
      </> : <>
        {engineButton}
        {coachButton}
        {takeBack && <Button variant="quiet" className="end" onClick={() => deleteFrom(currentId)}>Take back</Button>}
      </>}
    >
      {game && <p><ButtonLink variant="plain" size="sm" to={`/games/${game.id}`}>Open the review of this game</ButtonLink></p>}
      {params.get('from') === 'voice' && <p><ButtonLink variant="plain" size="sm" to="/play/voice">Back to the voice game</ButtonLink></p>}
      {gameErr && (
        <p className="ui-error" role="alert">{gameErr.text} {gameErr.retry && <Button variant="plain" size="sm" onClick={() => setReloads((n) => n + 1)}>Try again</Button>}</p>
      )}
      <EngineLines
        snap={engineOn ? snap : null}
        fen={currentFen}
        status={engineOn ? live.status : 'off'}
        error={engineOn ? live.error : undefined}
        count={prefs['review.lines']}
        onPlay={(uci) => play(currentId, uci)}
        onPreview={(uci) => setPreview(uci ? { fromFen: currentFen, uci } : null)}
        onResume={live.resume}
      />
      {verdict && <p className={`analysis-verdict mc-${verdict.cls}`}><MoveMark name={verdict.cls} />{moveName(verdictText(verdict))}</p>}

      {coachOpen && (
        <CoachChat
          className="boxed analysis-coach"
          target={coachTarget}
          chip={coachChip}
          suggestions={['What is the plan here?', 'What is the best move and why?', 'What does each side threaten?']}
          onPlayLine={playRun}
          onPreviewLine={(run) => setPreview(run ? { fromFen: run.fromFen, uci: run.uci } : null)}
          autoPlay={false}
          intro="Ask about a move or a plan in this position."
        />
      )}

      {over && <div className="ui-row">{coachButton}{engineButton}{takeBack && <Button variant="quiet" onClick={() => deleteFrom(currentId)}>Take back</Button>}</div>}

      <h2>Moves</h2>
      <MoveList tree={tree} current={currentId} onGo={setCurrentId} glyphOf={glyphOf} onDelete={deleteFrom} empty="No moves yet. Play one on the board, for either side." />

      <h2>Position</h2>
      {!over && <form className="ui-row fen-form" onSubmit={(e) => { e.preventDefault(); loadFen(fenInput); }}>
        <input
          className="grow"
          aria-label="Position in FEN notation"
          placeholder="Paste a position (FEN)"
          autoCapitalize="none" spellCheck={false} autoCorrect="off"
          value={fenInput}
          onChange={(e) => { setLoadError(''); setFenInput(e.target.value); }}
        />
        <Button type="submit" variant="plain" disabled={!fenInput.trim()}>Set it up</Button>
      </form>}
      {loadError && <p className="ui-error" role="alert">{loadError}</p>}
      <div className="fen-current" ref={fenRef}>{currentFen}</div>
      <div className="ui-row">
        <Button variant="plain" size="sm" onClick={copyFen} aria-live="polite">{copied === 'copied' ? 'Copied' : copied === 'selected' ? 'Selected, now copy it' : 'Copy the position'}</Button>
        {!over && <ButtonLink variant="plain" size="sm" to={sparLink(currentFen, orientation)}>Play it against Stockfish</ButtonLink>}
        {!over && <Button variant="quiet" size="sm" onClick={() => loadFen(START_FEN)}>Start position</Button>}
      </div>
      {over && <div className="tl-foot"><p className="keys">A or Esc back, N next, arrow keys step, F flip</p></div>}
    </TrainerLayout>
  );
}
