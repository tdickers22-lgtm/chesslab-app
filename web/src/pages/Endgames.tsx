import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Chess } from 'chess.js';
import { SECTIONS } from '../../../shared/ratings';
import { ENDGAME_FAMILIES, PRACTICAL_DECKS } from '../../../shared/routes';
import Board from '../components/Board';
import { api, errText } from '../lib/api';
import { moveName, viewSide } from '../lib/settings';
import { BarRating, RatedLine, RatingNumber, type Rated } from '../ratings/SectionRating';
import { outbox, sent } from '../trainer/browser';
import { Button, ButtonLink } from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { Page } from '../ui/Page';
import { Row, Rows } from '../ui/Row';
import Spinner from '../ui/Spinner';
import { StepBar, ToMove } from '../ui/StepBar';
import TrainerLayout from '../ui/TrainerLayout';
import { Verdict as Says } from '../ui/Verdict';
import Puzzles from './puzzles/Puzzles';

type Goal = 'win' | 'draw' | 'loss';
type Bucket = 'winning' | 'drawn' | 'losing';
type Status = 'playing' | 'won' | 'drawn' | 'lost';

interface CuratedDrill {
  id: string; name: string; desc: string; goal: 'win' | 'draw'; theme: string;
  positionCount?: number; variants?: unknown[];
}

interface ClassicPosition {
  fen: string; goal: Goal; side: 'white' | 'black'; label: string; desc: string;
  ref: string; theme: string; classicRef: string; hasSetup: boolean;
}

interface DeckCursor { index: number; seed: number }

function readCursor(key: string, previous?: DeckCursor): DeckCursor {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as DeckCursor | null;
    if (saved && Number.isSafeInteger(saved.index) && saved.index >= 0
      && Number.isInteger(saved.seed) && saved.seed >= 0 && saved.seed <= 0xffffffff) return saved;
  } catch {  }
  return previous ?? { index: 0, seed: Math.floor(Math.random() * 0x100000000) };
}

function mixedTopic(topics: string[], { index, seed }: DeckCursor): string {
  let state = seed ^ Math.imul(0x9e3779b1, Math.floor(index / topics.length) + 1);
  for (let i = topics.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((state / 0x100000000) * (i + 1));
    [topics[i], topics[j]] = [topics[j], topics[i]];
  }
  return topics[index % topics.length];
}
interface MineDrill {
  id: string; fen: string; side: 'white' | 'black'; goal: Goal; severity: string;
  motifs: string[]; isRook: boolean; pieceCount: number; movePlayed: string; gameUrl: string | null; oppName: string | null; ts: number;
  needsInternet?: boolean;
}

interface OfflineInfo { localReady: boolean; maxOfflineMen: number; online: boolean; }
interface Drills { curated: CuratedDrill[]; mine: MineDrill[]; offline?: OfflineInfo; practiceMoves?: number; }

interface Verdict {
  category: string; bucket: Bucket; goal: Goal; dtz: number | null; dtm: number | null;
  moves: { uci: string; san: string; category: string; dtz: number | null }[];
}

interface Active {
  fen0: string; goal: Goal; side: 'white' | 'black'; label: string; desc: string;
  source: 'curated' | 'mine'; ref: string; theme?: string;
  gameUrl?: string | null;
  deck?: string;
  classic?: { id: string; hasSetup: boolean };

  section: string;
  result: { kind: 'classic' | 'own' | 'convert'; ref: string; goal?: Goal };
}

function played(fen: string, move: string): string {
  if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)) {
    try { return moveName(new Chess(fen).move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] }).san); } catch {  }
  }
  return moveName(move);
}

function minePosition(m: MineDrill): Active {
  return {
    fen0: m.fen, goal: m.goal, side: m.side,
    label: `Your game${m.oppName ? ` against ${m.oppName}` : ''}`,
    desc: `You had a ${m.goal === 'win' ? 'win' : 'draw'} here and played ${played(m.fen, m.movePlayed)}.`,
    source: 'mine', ref: m.id, theme: m.isRook ? 'rookEndgame' : 'endgame', gameUrl: m.gameUrl,
    section: m.goal === 'draw' ? 'endgame.draws' : 'endgame.wins', result: { kind: 'own', ref: m.id, goal: m.goal },
  };
}

interface Ref { gameId: string; ply: number }
type PlayoutKind = 'convert' | 'rookeg';
interface Playout {
  kind: PlayoutKind;

  refs: Ref[];
}

interface GamePayload {
  game: { id: string; color: 'white' | 'black'; oppName: string | null; url: string | null; pgn?: string };
  mistakes: { ply: number; fen: string | null; movePlayed: string; evalBefore: number; severity: string }[];
}

function parseRefs(raw: string | null | undefined): Ref[] {
  if (!raw) return [];
  const out: Ref[] = [];
  for (const part of raw.split(',')) {
    const i = part.lastIndexOf(':');
    if (i <= 0) continue;
    const gameId = part.slice(0, i);
    const ply = Number(part.slice(i + 1));
    if (gameId && Number.isInteger(ply) && ply >= 1) out.push({ gameId, ply });
  }
  return out;
}
const refKey = (r: Ref) => `${r.gameId}:${r.ply}`;

function playoutOf(params: URLSearchParams, family?: string): Playout | null {
  const mode = params.get('mode');
  const type = params.get('type');
  const kind: PlayoutKind | null = mode === 'convert' || family === 'convert' ? 'convert' : type === 'own' ? 'rookeg' : null;
  if (!kind) return null;
  return { kind, refs: parseRefs(params.get('targets')) };
}

function inferGoal(evalBefore: number): Goal {
  if (evalBefore > 120) return 'win';
  if (evalBefore > -120) return 'draw';
  return 'loss';
}
function menOnBoard(fen: string): number { return (fen.split(' ')[0].match(/[a-zA-Z]/g) || []).length; }
function turnOf(fen: string): 'white' | 'black' { return fen.split(' ')[1] === 'b' ? 'black' : 'white'; }

async function resolveRef(kind: PlayoutKind, ref: Ref): Promise<Active> {
  const g = await api<GamePayload>(`/games/${encodeURIComponent(ref.gameId)}`);
  const his: 'white' | 'black' = g.game.color === 'black' ? 'black' : 'white';
  const opp = g.game.oppName;
  const label = `Your game${opp ? ` against ${opp}` : ''}`;
  const base = { side: his, label, source: 'mine' as const, ref: refKey(ref), gameUrl: g.game.url ?? null };

  if (kind === 'rookeg') {

    const m = g.mistakes.find((x) => x.ply === ref.ply);
    if (!m || !m.fen) throw new Error(`move ${Math.ceil(ref.ply / 2)} of this game is no longer in your mistakes`);
    if (turnOf(m.fen) !== his) throw new Error(`move ${Math.ceil(ref.ply / 2)} of this game is not your move`);
    const goal = inferGoal(m.evalBefore);
    return {
      ...base, fen0: m.fen, goal, theme: 'rookEndgame', section: goal === 'draw' ? 'endgame.draws' : 'endgame.wins', result: { kind: 'own', ref: refKey(ref), goal },
      desc: `Move ${Math.ceil(ref.ply / 2)}. You had a ${goal === 'win' ? 'win' : 'draw'} here and played ${played(m.fen, m.movePlayed)}.`,
    };
  }

  if (!g.game.pgn) throw new Error('this game has no PGN stored');
  const chess = new Chess();
  try { chess.loadPgn(g.game.pgn); } catch { throw new Error('this game\'s PGN could not be replayed'); }
  const hist = chess.history({ verbose: true });
  let i = ref.ply - 1;
  if (!hist[i]) throw new Error('the game was over before that move');

  if (turnOf(hist[i].before) !== his) i += 1;
  if (!hist[i]) throw new Error('the game ended before your next move');
  return {
    ...base, fen0: hist[i].before, goal: 'win', theme: 'conversion', section: 'endgame.convert', result: { kind: 'convert', ref: refKey(ref) },
    desc: `Move ${Math.ceil((i + 1) / 2)}: you were winning here by three pawns or more. Win it. A move that lets it slip is taken back.`,
  };
}

interface MoveResp {
  quality: 'best' | 'good' | 'blunder' | 'unknown';
  note: string; userSan: string; bestMove: { uci: string; san: string } | null; advanced: boolean;

  verified: boolean;
  gradedBy: 'tablebase' | 'engine' | null;
  fen?: string; lastMove?: [string, string]; reply?: { uci: string; san: string; source: string } | null;
  verdict?: Verdict | null; status?: Status | null; statusVerified?: boolean;
  completion?: string;
}

function serverNote(e: unknown, fallback: string): string {
  const m = /^\d+:\s*([\s\S]*)$/.exec((e as Error)?.message || '');
  return m?.[1] || fallback;
}

export default function Endgames() {
  const { family } = useParams();
  const [params] = useSearchParams();
  const playout = playoutOf(params, family);
  if (family === 'master') return <Puzzles key="master" fixed="endgame~masterVsMaster" prompt="Find the best move. It is from a game between titled players." />;
  if (playout) return <Trainer key={`${family}?${params}`} playout={playout} />;
  if (!family) return <List />;
  const known = [...ENDGAME_FAMILIES, ...PRACTICAL_DECKS].some((f) => f.id === family);
  if (!known) return <Page><EmptyState title="There is no such ending" action={<ButtonLink to="/endgames">Endgames</ButtonLink>} /></Page>;
  return <Trainer key={family} deck={family} playout={null} />;
}

function List() {
  const [drills, setDrills] = useState<Drills | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => { api<Drills>('/tablebase/drills').then(setDrills).catch(() => {  }); }, []);
  const mine = drills?.mine ?? [];
  const count = (id: string) => (id === 'wins' ? mine.filter((m) => m.goal === 'win').length || undefined : id === 'draws' ? mine.filter((m) => m.goal === 'draw').length || undefined : undefined);
  const puzzles = SECTIONS.filter((s) => s.group === 'endgames' && s.parent === 'endgame' && s.to.startsWith('/puzzles?'));
  return (
    <Page>
      <BarRating id="endgame" />
      <p>The tablebase knows every position with few pieces, so it can tell you at once if a move lets the result slip.</p>
      <h2>Kinds of endings</h2>
      <Rows>{ENDGAME_FAMILIES.map((f) => <Row key={f.id} to={`/endgames/${f.id}`} name={f.label} note={f.hint} count={<RatingNumber id={f.id === 'mixed' ? 'endgame' : `endgame.${f.id}`} />} />)}</Rows>
      <h2>Endgame puzzles</h2>
      <Rows>
        <Row to="/puzzles?theme=endgame" name="All of them" note="They count here, not for your Puzzles rating" count={<RatingNumber id="endgame" />} />
        {puzzles.map((s) => <Row key={s.id} to={s.to} name={s.label} count={<RatingNumber id={s.id} />} />)}
      </Rows>
      <h2>Practical endings</h2>
      <Rows>{PRACTICAL_DECKS.map((f) => <Row key={f.id} to={`/endgames/${f.id}`} name={f.label} note={count(f.id) ? `${f.hint}. ${count(f.id)} positions` : f.hint} count={<RatingNumber id={`endgame.${f.id}`} />} />)}</Rows>
      <h2>Your endings, one by one</h2>
      {!drills && <Spinner label="Loading" />}
      {drills && mine.length === 0 && <p className="ui-muted">None yet. They come from your analysed games.</p>}
      <Rows>
        {(all ? mine : mine.slice(0, 10)).map((m) => (
          <Row key={m.id} to={`/endgames?type=own&targets=${encodeURIComponent(m.id)}`} name={`${m.goal === 'win' ? 'A win' : 'A draw'} you let slip${m.oppName ? ` against ${m.oppName}` : ''}`}
            note={`${m.isRook ? 'Rook ending, ' : ''}${m.pieceCount} pieces. You played ${played(m.fen, m.movePlayed)}`} count={new Date(m.ts > 1e12 ? m.ts : m.ts * 1000).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })} />
        ))}
      </Rows>
      {!all && mine.length > 10 && <p><Button variant="plain" onClick={() => setAll(true)}>Show all {mine.length}</Button></p>}
    </Page>
  );
}

function Trainer({ deck: wanted, playout }: { deck?: string; playout: Playout | null }) {
  const [flip, setFlip] = useState(false);
  const [drills, setDrills] = useState<Drills | null>(null);
  const [active, setActive] = useState<Active | null>(null);
  const [loadingClassic, setLoadingClassic] = useState(false);

  const [playRefs, setPlayRefs] = useState<Ref[] | null>(null);
  const [playIdx, setPlayIdx] = useState(0);
  const [resolving, setResolving] = useState(false);

  const [playNote, setPlayNote] = useState<string | null>(null);
  const resolved = useRef(new Map<string, Promise<Active>>());
  const [fen, setFen] = useState<string>('8/8/8/8/8/8/8/8 w - - 0 1');
  const [lastMove, setLastMove] = useState<[string, string] | undefined>();
  const [sans, setSans] = useState<string[]>([]);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [status, setStatus] = useState<Status>('playing');
  const [completion, setCompletion] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ quality: string; text: string } | null>(null);
  const [shapes, setShapes] = useState<{ orig: string; dest?: string; brush: string }[]>([]);
  const [thinking, setThinking] = useState(false);
  const [mistakes, setMistakes] = useState(0);
  const [showHint, setShowHint] = useState(false);

  const [grader, setGrader] = useState<'tablebase' | 'engine' | 'none'>('tablebase');
  const [error, setError] = useState<string | null>(null);

  const refNow = useRef<string | null>(null); refNow.current = active?.result.ref ?? null;
  const chessRef = useRef(new Chess());
  const statusRef = useRef<Status>('playing');
  statusRef.current = status;

  const [got, setGot] = useState<Rated | undefined>(), sentRef = useRef(false), lookRef = useRef(0);
  const failedRef = useRef(false);
  const runRef = useRef(0);
  const classicCursors = useRef(new Map<string, DeckCursor>());
  const classicRequest = useRef<{ cancelled: boolean } | null>(null);

  const loadDrills = useCallback(() => {
    api<Drills>('/tablebase/drills').then(setDrills).catch(() => setError('The endings could not be loaded.'));
  }, []);
  useEffect(() => { if (!playout) loadDrills(); }, [loadDrills, playout]);
  useEffect(() => () => {
    if (classicRequest.current) classicRequest.current.cancelled = true;
  }, []);

  const startDrill = useCallback((a: Active, again = false) => {
    const chess = new Chess();
    try { chess.load(a.fen0); } catch { setError('This position could not be loaded.'); return; }
    chessRef.current = chess;
    if (!again) { sentRef.current = false; lookRef.current++; setGot(undefined); }
    setActive(a);
    setFen(a.fen0);
    setLastMove(undefined);
    setSans([]);
    setVerdict(null);
    setStatus('playing');
    setCompletion(null);
    setFeedback(null);
    setShapes([]);
    setMistakes(0);
    setShowHint(false);
    setThinking(false);
    setError(null);
    failedRef.current = false;

    const runId = ++runRef.current;

    if ((a.fen0.split(' ')[0].match(/[a-z]/gi) ?? []).length > 7) { setGrader('engine'); return; }
    setGrader('tablebase');
    api<Verdict>(`/tablebase/probe?fen=${encodeURIComponent(a.fen0)}`)
      .then((v) => {
        if (runRef.current !== runId) return;
        const initial = !playout && v.category === 'cursed-win' ? { ...v, goal: 'draw' as const, bucket: 'drawn' as const } : v;
        setVerdict(initial);
        setGrader('tablebase');
        setActive((prev) => (prev ? { ...prev, goal: initial.goal } : prev));
      })

      .catch(() => { if (runRef.current === runId) setGrader('engine'); });
  }, [playout]);

  const startFromDeck = useCallback(async (deck: string) => {
    if (classicRequest.current) return;
    if (!drills?.curated.length) return;
    const own = deck === 'wins' ? drills.mine.filter((m) => m.goal === 'win') : deck === 'draws' ? drills.mine.filter((m) => m.goal === 'draw') : drills.mine;
    const cursorFor = (id: string) => {
      const key = `chesslab.endgameDeck.${id}`;
      return { key, cursor: readCursor(key, classicCursors.current.get(key)) };
    };
    const mixed = deck === 'mixed';
    const queue = cursorFor(mixed ? 'mixed-blind' : deck);
    const topics = drills.curated.map((c) => c.id);
    if (drills.mine.length) topics.push('own');
    const topic = mixed ? mixedTopic(topics, queue.cursor) : deck === 'wins' || deck === 'draws' ? 'own' : deck;
    const positions = mixed ? cursorFor(topic) : queue;
    const request = { cancelled: false };
    classicRequest.current = request;
    setLoadingClassic(true);
    setError(null);
    try {
      await sent();
      const last = refNow.current ? `&not=${encodeURIComponent(refNow.current)}` : '';
      let nextDrill: Active;
      if (topic === 'own') {
        if (!own.length) { setEmpty(true); return; }

        const { ref } = await api<{ ref: string | null }>(`/tablebase/pick?deck=${deck === 'wins' || deck === 'draws' ? deck : 'own'}${last}`);
        nextDrill = minePosition(own.find((m) => m.id === ref) ?? own[(positions.cursor.seed + positions.cursor.index) % own.length]);
      } else {
        const params = new URLSearchParams({
          type: topic, index: String(positions.cursor.index), seed: String(positions.cursor.seed), near: '1',
        });
        const v = await api<ClassicPosition>(`/tablebase/drill?${params}${last}`);
        nextDrill = {
          fen0: v.fen, goal: v.goal, side: v.side, label: v.label, desc: v.desc,
          source: 'curated', ref: v.ref, theme: v.theme, classic: { id: v.classicRef, hasSetup: v.hasSetup },
          section: `endgame.${topic}`, result: { kind: 'classic', ref: v.classicRef },
        };
      }
      if (request.cancelled) return;
      for (const { key, cursor } of mixed ? [positions, queue] : [positions]) {
        const next = { ...cursor, index: cursor.index + 1 };
        classicCursors.current.set(key, next);
        try { localStorage.setItem(key, JSON.stringify(next)); } catch {  }
      }
      startDrill({ ...nextDrill, deck });
    } catch {
      if (!request.cancelled) setError('No position could be loaded.');
    } finally {
      if (classicRequest.current === request) {
        classicRequest.current = null;
        setLoadingClassic(false);
      }
    }
  }, [drills, startDrill]);

  const [empty, setEmpty] = useState(false);

  const begun = useRef(false);
  useEffect(() => { if (wanted && drills && !begun.current) { begun.current = true; void startFromDeck(wanted); } }, [wanted, drills, startFromDeck]);

  useEffect(() => {
    if (!playout) return;
    let cancelled = false;
    (async () => {
      let refs: Ref[] = playout.refs;
      try {
        if (!refs.length && playout.kind === 'convert') refs = parseRefs((await api<{ refs: string[] }>('/tablebase/convert-refs')).refs.join(','));
        if (!refs.length && playout.kind === 'rookeg') refs = parseRefs((await api<Drills>('/tablebase/drills')).mine.filter((m) => m.isRook).map((m) => m.id).join(','));
      } catch {  }
      if (!cancelled) setPlayRefs(refs);
    })();
    return () => { cancelled = true; };
  }, [playout]);

  useEffect(() => {
    if (!playout || !playRefs) return;
    const ref = playRefs[playIdx];
    if (!ref) return;
    const key = refKey(ref);
    let p = resolved.current.get(key);
    if (!p) { p = resolveRef(playout.kind, ref); resolved.current.set(key, p); }
    let cancelled = false;
    setResolving(true);
    p.then((a) => { if (!cancelled) startDrill(a); })
      .catch((e: unknown) => {
        if (cancelled) return;
        resolved.current.delete(key);

        setPlayNote(`One position was left out: ${errText(e)}.`);
        setPlayIdx(playIdx + 1);
        if (playIdx + 1 >= playRefs.length) setActive(null);
      })
      .finally(() => { if (!cancelled) setResolving(false); });
    return () => { cancelled = true; };
  }, [playout, playRefs, playIdx, startDrill]);

  const nextPosition = useCallback(() => {
    if (!playRefs) return;
    setPlayNote(null);
    const n = playIdx + 1;
    setPlayIdx(n);
    if (n >= playRefs.length) setActive(null);
  }, [playIdx, playRefs]);

  const report = useCallback((a: Active, ok: boolean) => {

    if (sentRef.current || a.goal === 'loss') return;
    sentRef.current = true;
    const look = lookRef.current;
    outbox.send('/tablebase/result', { ...a.result, ok, ts: Date.now() }, { ok: (r: Rated) => { if (lookRef.current === look) setGot(r); } });
  }, []);

  const enqueueFailure = useCallback((a: Active) => {
    if (failedRef.current) return;
    failedRef.current = true;
    api('/tablebase/fail', { json: {
      fen: a.fen0, goal: a.goal, side: a.side, label: a.label,
      themes: a.theme ? ['endgame', a.theme] : ['endgame'], source: a.source,
    } }).catch(() => {});
  }, []);

  const onMove = useCallback(async (from: string, to: string, promotion?: string) => {
    const a = active;
    if (!a || statusRef.current !== 'playing' || thinking) return;
    const uci = from + to + (promotion ?? '');
    const beforeFen = chessRef.current.fen();
    const runId = runRef.current;

    let optimisticFen: string;
    try {
      const scratch = new Chess(beforeFen);
      scratch.move({ from, to, promotion });
      optimisticFen = scratch.fen();
    } catch { return; }
    setFen(optimisticFen);
    setLastMove([from, to]);

    setThinking(true);
    setShowHint(false);
    setShapes([]);
    let resp: MoveResp;
    try {
      const mode = playout?.kind === 'convert' ? 'convert' : playout ? 'endgame' : 'practice';
      resp = await api<MoveResp>('/tablebase/move', { json: {
        fen: beforeFen, uci, goal: a.goal, mode, classicRef: a.classic?.id,
        startFen: mode === 'practice' && !a.classic ? a.fen0 : undefined,
        history: mode === 'practice' ? chessRef.current.history({ verbose: true }).map((move) => move.lan) : undefined,
      } });
      if (runRef.current !== runId) return;

      setGrader(resp.verified ? 'tablebase' : resp.gradedBy === 'engine' ? 'engine' : 'none');
    } catch (e) {
      if (runRef.current !== runId) return;
      setThinking(false);
      setGrader('none');
      setFen(beforeFen);
      setLastMove(undefined);
      setFeedback({ quality: 'unknown', text: serverNote(e, 'Your move could not be checked, so it was not played.') });
      return;
    }

    if (resp.quality === 'unknown' && !resp.advanced) {
      setFen(beforeFen);
      setLastMove(undefined);
      setFeedback({ quality: 'unknown', text: resp.note });
      setThinking(false);
      return;
    }

    if (resp.quality === 'blunder') {

      enqueueFailure(a); report(a, false);
      setMistakes((n) => n + 1);
      setFen(beforeFen);
      setLastMove(undefined);
      setFeedback({ quality: 'blunder', text: `${resp.userSan}. ${resp.note}${resp.bestMove ? ` ${resp.bestMove.san} was the move.` : ''}` });
      if (resp.bestMove) {
        setShapes([{ orig: resp.bestMove.uci.slice(0, 2), dest: resp.bestMove.uci.slice(2, 4), brush: 'green' }]);
      }
      setThinking(false);
      return;
    }

    if (!resp.advanced) {
      setFen(beforeFen);
      setLastMove(undefined);
      const note = a.deck === 'mixed' ? 'This keeps the result. Look for the key move.' : resp.note;
      setFeedback({ quality: 'unknown', text: `${resp.userSan}. ${note}` });
      setThinking(false);
      return;
    }

    try { chessRef.current.move({ from, to, promotion }); } catch {  }
    setSans((prev) => [...prev, resp.userSan]);

    if (resp.reply) {
      try { chessRef.current.move(resp.reply.san); }
      catch { if (resp.fen) chessRef.current.load(resp.fen); }
      setSans((prev) => [...prev, resp.reply!.san]);
    }
    if (resp.fen && chessRef.current.fen() !== resp.fen) chessRef.current.load(resp.fen);
    setFen(chessRef.current.fen());
    if (resp.lastMove) setLastMove(resp.lastMove);
    if (resp.verdict) setVerdict(resp.verdict);

    const qtext = resp.quality === 'best' ? resp.note
      : resp.quality === 'good' ? resp.note
        : resp.note || 'Played.';
    setFeedback(resp.completion ? null : { quality: resp.quality, text: `${resp.userSan}. ${qtext}` });

    if (resp.status && resp.status !== 'playing') {
      setStatus(resp.status);
      setCompletion(resp.completion ?? null);
      if (resp.status === 'lost') enqueueFailure(a);
      report(a, resp.status === 'won' || (resp.status === 'drawn' && a.goal !== 'win'));
    }
    setThinking(false);
  }, [active, thinking, enqueueFailure, report, playout]);

  const revealHint = useCallback(async () => {
    const cur = chessRef.current.fen();
    const runId = runRef.current;
    setShowHint(true);
    if (active) report(active, false);
    try {
      const b = await api<{ bestMove: string | null; san: string | null }>('/tablebase/best', {
        json: { fen: cur, classicRef: active?.classic?.id },
      });
      if (runRef.current !== runId || chessRef.current.fen() !== cur) return;
      if (b.bestMove) setShapes([{ orig: b.bestMove.slice(0, 2), dest: b.bestMove.slice(2, 4), brush: 'blue' }]);
    } catch {
      if (runRef.current === runId && chessRef.current.fen() === cur) setGrader('none');
    }
  }, [active, report]);

  const retry = useCallback(() => { if (active) startDrill({ ...active }, true); }, [active, startDrill]);

  const userTurn = active ? fen.split(' ')[1] === (active.side === 'white' ? 'w' : 'b') : false;
  const movable = active && status === 'playing' && userTurn && !thinking && !loadingClassic ? active.side : 'none';
  const startNo = active ? parseInt(active.fen0.split(' ')[5] || '1', 10) || 1 : 1;
  const blackFirst = active ? active.fen0.split(' ')[1] === 'b' : false;
  const line = sans.map((m, i) => {
    const k = i + (blackFirst ? 1 : 0);
    return k % 2 === 0 ? `${startNo + k / 2}. ${m}` : i === 0 ? `${startNo}... ${m}` : m;
  }).join(' ');

  const goalBucket: Bucket = active ? (active.goal === 'win' ? 'winning' : active.goal === 'loss' ? 'losing' : 'drawn') : 'drawn';
  const bigBoard = active ? menOnBoard(fen) > 7 : false;
  const classic = active?.classic;
  const deck = active?.deck;
  const concealed = deck === 'mixed' && status === 'playing';
  const findingSetup = classic?.hasSetup && status === 'playing';
  const practiceLimit = !playout && !classic?.hasSetup && !concealed ? drills?.practiceMoves : undefined;
  const RESULT: Record<Bucket, string> = { winning: 'win', drawn: 'draw', losing: 'loss' };

  if (error && !active) return <Page><EmptyState title={error} action={<Button onClick={() => { setError(null); begun.current = false; loadDrills(); }}>Try again</Button>} /></Page>;
  if (empty || (playout && playRefs?.length === 0)) return <Page><EmptyState title="Nothing here yet" body="These come from your analysed games." action={<ButtonLink to="/endgames">Other endings</ButtonLink>} /></Page>;
  if (!active && playout && playRefs && playIdx >= playRefs.length) return <Page><EmptyState title="Done" body={playNote ?? 'You played every one of them out.'} action={<ButtonLink to="/endgames">Other endings</ButtonLink>} /></Page>;

  return (
    <TrainerLayout
      board={<Board key={runRef.current} fen={fen} orientation={viewSide(active?.side ?? 'white', flip)} lastMove={lastMove} movableColor={movable as 'white' | 'black' | 'none'} onMove={onMove} shapes={shapes} />}
      strip={<StepBar onFlip={() => setFlip((f) => !f)} />}
      actions={active && (
        <>

          {status === 'playing' && !bigBoard && <Button variant="plain" onClick={revealHint} disabled={thinking || showHint || loadingClassic}>Show me</Button>}
          <Button variant="plain" onClick={retry} disabled={loadingClassic}>Start again</Button>
          {deck && <Button className="end" disabled={loadingClassic} onClick={() => void startFromDeck(deck)}>Next</Button>}
          {playout && playRefs && playRefs.length > 1 && <Button className="end" onClick={nextPosition} disabled={resolving}>Next</Button>}
        </>
      )}
    >
      <BarRating id={wanted === 'mixed' || !active ? (playout?.kind === 'convert' ? 'endgame.convert' : 'endgame') : active.section} />
      {!active && <Spinner label="Loading a position" />}
      {active && (
        <>
          <ToMove side={active.side} />
          <p className="ui-prompt">{concealed || findingSetup ? 'Find the best move.' : active.goal === 'win' ? 'Win this.' : active.goal === 'draw' ? 'Hold the draw.' : 'Hold on as long as you can.'}</p>
          {!concealed && <p>{active.label}. {active.desc}</p>}
          {status === 'playing' && practiceLimit && sans.length > 0 && <p className="ui-muted">Move {Math.floor(sans.length / 2) + 1} of {practiceLimit}</p>}
          {status !== 'playing' ? (
            <Says tone={status === 'lost' || (status === 'drawn' && active.goal === 'win') ? 'wrong' : 'right'} title={completion ?? (status === 'won' ? 'You won it.' : status === 'drawn' ? (active.goal === 'draw' ? 'You held it.' : 'It is a draw.') : 'It slipped away.')}>
              <p>{mistakes === 0 ? 'Not one move let it slip.' : `${mistakes} ${mistakes === 1 ? 'move' : 'moves'} let it slip on the way.`}</p>
            </Says>
          ) : feedback && <Says tone={feedback.quality === 'blunder' ? 'wrong' : feedback.quality === 'unknown' ? undefined : 'right'} title={moveName(feedback.text)} />}

          {(status !== 'playing' || got) && <RatedLine section={active.section} got={got} />}
          {thinking && <p className="ui-muted">Checking</p>}
          {line && <p>{moveName(line)}</p>}
          {playNote && <p className="ui-muted">{playNote}</p>}
          <div className="tl-foot">
            {!concealed && verdict && <p>Tablebase {RESULT[verdict.bucket]}{verdict.bucket !== goalBucket ? ', not what you are playing for' : ''}.</p>}
            {grader === 'engine' && (!concealed || sans.length > 0) && <p>{bigBoard ? 'With more than 7 pieces there is no tablebase. Stockfish checks your moves until enough are gone.' : 'The tablebase has no answer for this position, so Stockfish checks your moves.'}</p>}
            {grader === 'none' && <p className="ui-error">Your move could not be checked. Without internet the tables go up to 5 pieces.</p>}
            {active.source === 'mine' && !concealed && <p>If it slips again it comes back in My mistakes.{active.gameUrl && <> <a href={active.gameUrl} target="_blank" rel="noreferrer">The game on chess.com</a></>}</p>}
            {playout && playRefs && playRefs.length > 1 && <p>{Math.min(playIdx + 1, playRefs.length)} of {playRefs.length}</p>}
          </div>
        </>
      )}
    </TrainerLayout>
  );
}
