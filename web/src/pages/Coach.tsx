import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Chess } from 'chess.js';
import Board from '../components/Board';
import { api, wsUrl } from '../lib/api';
import { moveName, pref, setPref, viewSide } from '../lib/settings';
import { useStudyBusy } from '../lib/studyTracker';
import { themeName } from '../../../shared/puzzleThemes';
import { ENDGAME_GROUPS, familiesOf } from '../../../shared/endgames';
import { SPAR_LEVELS, type OpenSpar, type SparColor, type SparFrom, type SparLevel, type SparStart } from '../../../shared/spar';
import { Button, ButtonLink } from '../ui/Button';
import { Field, Select } from '../ui/Controls';
import { na, Row, Rows } from '../ui/Row';
import { lineText } from '../ui/Moves';
import { StepBar } from '../ui/StepBar';
import { Segmented } from '../ui/Tabs';
import TrainerLayout from '../ui/TrainerLayout';
import { Verdict } from '../ui/Verdict';
import './coach.css';

type Phase = 'idle' | 'connecting' | 'playing' | 'over';

interface TimeControlOpt { id: string; label: string; base: number; inc: number; }

interface Summary {
  elo: number;
  elos?: Record<string, number>;
  defaultTc?: string;
  timeControls?: TimeControlOpt[];
  record: { n: number; w: number; d: number; l: number };
  recent: {
    id: number; gameRef: string; ts: number; color: string; result: string;
    engineElo: number; targetThemes: string[]; plies: number; analyzed: number;
  }[];

  opening?: { name: string; path: string[]; color: 'white' | 'black' } | null;

  open?: OpenSpar | null;
}
interface MyOpening { id: string; color: 'white' | 'black'; name: string; path: string[]; n: number }

interface GameOverMsg {
  result: 'win' | 'loss' | 'draw';
  reason: string;
  targetThemes: string[];
  debriefPending: boolean;

  near?: boolean;
  clock?: { white: number; black: number };
  summary: {
    exercised: Record<string, number>;
    plies: number;
    engineEloBefore: number;
    engineEloAfter: number;
    eloDelta: number;
    gameRef: string;
    tc: string;
  };
}

interface DebriefPos {
  ply: number; fen: string; yourMove: string; bestMove: string;
  severity: string; motifs: string[]; oneLine: string; cpLoss: number;
  phase: string; onTarget: boolean;
}
interface DebriefMsg {
  gameRef: string;
  targetThemes: string[];
  themeStats: { theme: string; created: number; slipped: number }[];
  queued: number;
  positions: DebriefPos[];
  note?: string;
}

const FALLBACK_TCS: TimeControlOpt[] = [
  { id: '5+3', label: '5 + 3 blitz', base: 300000, inc: 3000 },
  { id: '10+0', label: '10 min', base: 600000, inc: 0 },
  { id: '15+10', label: '15 + 10', base: 900000, inc: 10000 },
];

const START_FEN = new Chess().fen();
const playable = (fen: string | null): string | null => { try { const c = new Chess(fen ?? ''); return c.isGameOver() ? null : c.fen(); } catch { return null; } };

const TRIES = 5;

function ending(result: 'win' | 'loss' | 'draw', reason: string): string {
  if (reason === 'resignation') return 'You resigned.';
  if (reason === 'coach engine failure') return 'Stockfish stopped. This game does not count.';
  if (result === 'draw') {
    return ({ stalemate: 'A draw by stalemate.', 'threefold repetition': 'A draw. The position came up three times.', 'insufficient material': 'A draw. Nobody can mate any more.',
      'timeout vs insufficient material': 'A draw. The clock ran out, and there is not enough left to mate.', 'fifty-move rule': 'A draw by the fifty move rule.', 'draw agreed': 'A draw. Stockfish took it.' } as Record<string, string>)[reason] ?? 'A draw.';
  }
  const by = reason === 'timeout' ? ' on time' : reason === 'checkmate' ? ' by checkmate' : '';
  return `You ${result === 'win' ? 'won' : 'lost'}${by}.`;
}
const sideName = (c: 'white' | 'black') => (c === 'white' ? 'White' : 'Black');
const VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };

function lead(fen: string): number {
  let n = 0;
  for (const ch of fen.split(' ')[0]) { const v = VAL[ch.toLowerCase()]; if (v) n += ch === ch.toLowerCase() ? -v : v; }
  return n;
}

const topic = (t: string) => { const n = themeName(t); return n ? n.toLowerCase() : t.replace(/([A-Z])/g, ' $1').toLowerCase(); };

function fmtClock(ms: number) {
  const clamped = Math.max(0, ms);
  const total = clamped / 1000;
  const m = Math.floor(total / 60);
  const sec = Math.floor(total % 60);
  const base = `${m}:${String(sec).padStart(2, '0')}`;
  return clamped < 20000 ? `${base}.${Math.floor((total * 10) % 10)}` : base;
}

function debriefArrows(fen: string, yourSan: string, bestSan: string) {
  const shapes: { orig: string; dest: string; brush: 'red' | 'green' }[] = [];
  try { const c = new Chess(fen); const m = c.move(bestSan); shapes.push({ orig: m.from, dest: m.to, brush: 'green' }); } catch {  }
  try { const c = new Chess(fen); const m = c.move(yourSan); shapes.push({ orig: m.from, dest: m.to, brush: 'red' }); } catch {  }
  return shapes;
}

export default function Coach() {
  const [phase, setPhase] = useState<Phase>('idle');

  useStudyBusy('coach-game', phase === 'playing');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [tc, setTc] = useState(String(pref('spar.clock')));
  const [level, setLevel] = useState<SparLevel>(pref('spar.level') as SparLevel);
  const [params, setParams] = useSearchParams();

  const board = useMemo(() => { const f = playable(params.get('fen')); return f ? { fen: f, color: (params.get('color') === 'black' ? 'black' : 'white') as 'white' | 'black', name: params.get('name') ?? '' } : null; }, [params]);
  const [from, setFrom] = useState<SparFrom>(board ? 'board' : params.get('ending') ? 'endgame' : 'normal');
  const [want, setWant] = useState<SparColor>(board?.color ?? 'turn');
  const [family, setFamily] = useState(params.get('ending') ?? 'mixed');
  const [mine, setMine] = useState<MyOpening[] | null>(null);
  const [pick, setPick] = useState('');

  const [fresh, setFresh] = useState(false);
  const [near, setNear] = useState(true);
  const [title, setTitle] = useState<string | null>(null);
  const [color, setColor] = useState<'white' | 'black'>('white');
  const [engineElo, setEngineElo] = useState(0);
  const [fen, setFen] = useState(START_FEN);
  const [start, setStart] = useState(START_FEN);
  const [sans, setSans] = useState<string[]>([]);
  const [lastMove, setLastMove] = useState<[string, string] | undefined>();
  const [thinking, setThinking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState<GameOverMsg | null>(null);
  const [debrief, setDebrief] = useState<DebriefMsg | null>(null);
  const [clock, setClock] = useState<{ white: number; black: number }>({ white: 600000, black: 600000 });
  const [flip, setFlip] = useState(false);
  const [sure, setSure] = useState(false);

  const [look, setLook] = useState<DebriefPos | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const tries = useRef(0);
  const again = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const chessRef = useRef(new Chess());
  const phaseRef = useRef<Phase>('idle');
  phaseRef.current = phase;
  const tcRef = useRef(tc);
  tcRef.current = tc;
  const colorRef = useRef<'white' | 'black'>('white');
  const clockRef = useRef({ white: 600000, black: 600000, ticking: null as 'white' | 'black' | null, at: Date.now() });
  const noteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const drawPendingRef = useRef(false);

  const refreshSummary = useCallback(() => {
    api<Summary>('/coach/summary').then((s) => {
      setSummary(s);
      if (s.defaultTc && s.timeControls?.some((t) => t.id === tcRef.current)) return;
      if (s.defaultTc) setTc(s.defaultTc);
    }).catch(() => {});
  }, []);

  useEffect(() => { refreshSummary(); }, [refreshSummary]);
  useEffect(() => () => { const ws = wsRef.current; wsRef.current = null; ws?.close(); clearTimeout(noteTimer.current); clearTimeout(again.current); }, []);

  useEffect(() => {
    if (from !== 'opening' || mine) return;
    let gone = false;
    api<{ openings: MyOpening[] }>('/coach/openings').then((d) => { if (!gone) { setMine(d.openings); setPick((p) => p || (d.openings[0]?.id ?? '')); } }).catch(() => { if (!gone) setMine([]); });
    return () => { gone = true; };
  }, [from, mine]);

  useEffect(() => {
    const id = setInterval(() => {
      const c = clockRef.current;
      if (!c.ticking) return;
      const elapsed = Date.now() - c.at;
      setClock({
        white: c.ticking === 'white' ? Math.max(0, c.white - elapsed) : c.white,
        black: c.ticking === 'black' ? Math.max(0, c.black - elapsed) : c.black,
      });
    }, 200);
    return () => clearInterval(id);
  }, []);

  const syncClock = useCallback((clk: { white: number; black: number } | undefined, fenStr: string | null) => {
    if (!clk) return;
    let ticking: 'white' | 'black' | null = null;
    if (fenStr) {
      const stm = fenStr.split(' ')[1] === 'w' ? 'white' : 'black';
      ticking = stm === colorRef.current ? colorRef.current : null;
    }
    clockRef.current = { white: clk.white, black: clk.black, ticking, at: Date.now() };
    setClock({ white: clk.white, black: clk.black });
  }, []);

  const showNote = useCallback((text: string) => {
    setNote(text);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 4000);
  }, []);

  const handleMsg = useCallback((msg: any) => {
    switch (msg.type) {
      case 'started':
        tries.current = 0;
        try { chessRef.current = new Chess(msg.start ?? undefined); for (const m of msg.moves ?? []) chessRef.current.move(m); }
        catch { chessRef.current = new Chess(msg.fen); }
        drawPendingRef.current = false;
        colorRef.current = msg.color;
        setColor(msg.color);
        setEngineElo(msg.engineElo);
        setNear(msg.near !== false);
        setTitle(msg.name ?? null);
        setStart(msg.start ?? START_FEN);
        setFen(msg.fen ?? START_FEN);
        setSans(msg.moves ?? []);
        setLastMove(msg.last ? [msg.last.slice(0, 2), msg.last.slice(2, 4)] : undefined);
        setFresh(false);
        setOver(null);
        setDebrief(null);
        setLook(null); setSure(false);
        setError(null);
        setPhase('playing');
        setThinking((msg.fen ?? START_FEN).split(' ')[1] !== (msg.color === 'white' ? 'w' : 'b'));
        syncClock(msg.clock, msg.fen ?? START_FEN);
        break;
      case 'noGame':
        setPhase('idle');
        refreshSummary();
        break;
      case 'elsewhere':
        phaseRef.current = 'idle';
        setPhase('idle');
        setError('This game goes on in another window.');
        break;
      case 'engineMove': {
        try { chessRef.current.move(msg.san); }
        catch { chessRef.current = new Chess(msg.fen); }
        setFen(msg.fen);
        setSans((prev) => [...prev, msg.san]);
        setLastMove([msg.uci.slice(0, 2), msg.uci.slice(2, 4)]);
        setThinking(false);
        syncClock(msg.clock, msg.fen);
        break;
      }
      case 'state':

        if (chessRef.current.fen() !== msg.fen) { try { chessRef.current = new Chess(msg.fen); } catch {  } }
        setFen(msg.fen);
        if (Array.isArray(msg.moves)) setSans(msg.moves);
        if (msg.note) showNote(msg.note);

        if (msg.fen.split(' ')[1] === (colorRef.current === 'white' ? 'w' : 'b')) {
          drawPendingRef.current = false;
          setThinking(false);
        }
        syncClock(msg.clock, msg.fen);
        break;
      case 'gameOver':
        setOver(msg);
        setDebrief(null);
        setPhase('over');
        setThinking(false);
        drawPendingRef.current = false;
        clockRef.current = { ...clockRef.current, ticking: null };
        if (msg.clock) setClock(msg.clock);
        setSummary((x) => x && { ...x, open: null });
        setTimeout(refreshSummary, 300);
        break;
      case 'debrief':
        setDebrief(msg);
        break;
      case 'error':
        if (phaseRef.current === 'connecting') { setPhase('idle'); setError(msg.message); }
        else showNote(msg.message);

        if (drawPendingRef.current) {
          drawPendingRef.current = false;
          setThinking(false);
        }
        break;
    }
  }, [refreshSummary, showNote, syncClock]);

  const say = useCallback((what: { type: 'start' } & SparStart | { type: 'resume' }) => {
    setError(null);
    setOver(null);
    setDebrief(null);
    setPhase('connecting');
    const payload = JSON.stringify(what);
    const open = wsRef.current;
    if (open && open.readyState === WebSocket.OPEN) { open.send(payload); return; }
    const ws = new WebSocket(wsUrl('/ws/coach'));
    wsRef.current = ws;
    ws.onopen = () => ws.send(payload);
    ws.onmessage = (e) => { try { handleMsg(JSON.parse(e.data)); } catch {  } };
    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      wsRef.current = null;
      const p = phaseRef.current;
      if (p !== 'playing' && p !== 'connecting') return;
      setThinking(false);
      clockRef.current = { ...clockRef.current, ticking: null };

      if ((p === 'playing' || tries.current > 0) && tries.current < TRIES) {
        tries.current++;
        setPhase('connecting');
        again.current = setTimeout(() => say({ type: 'resume' }), 1500);
        return;
      }
      tries.current = 0;
      setError('ChessLab does not answer. Your game is kept, go on with it later.');
      setPhase('idle');
      refreshSummary();
    };
    ws.onerror = () => {  };
  }, [handleMsg, refreshSummary]);

  const chosen = mine?.find((o) => o.id === pick) ?? null;
  const startGame = useCallback(() => {
    say({
      type: 'start', tc: tcRef.current, level, color: want, from,
      ...(from === 'board' && board && { fen: board.fen, name: board.name }),
      ...(from === 'endgame' && { family }),
      ...(from === 'opening' && chosen && { path: chosen.path, name: chosen.name, color: chosen.color }),
    });
  }, [say, level, want, from, board, family, chosen]);

  const onMove = useCallback((from: string, to: string, promotion?: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || phaseRef.current !== 'playing') return;
    try {
      const m = chessRef.current.move({ from, to, promotion });
      setFen(chessRef.current.fen());
      setSans((prev) => [...prev, m.san]);
      setLastMove([from, to]);
    } catch { return; }
    setThinking(true);
    clockRef.current = { ...clockRef.current, ticking: null };
    ws.send(JSON.stringify({ type: 'move', uci: from + to + (promotion ?? '') }));
  }, []);

  const resign = useCallback(() => {
    if (!sure && pref('spar.askResign')) { setSure(true); return; }
    setSure(false);
    wsRef.current?.send(JSON.stringify({ type: 'resign' }));
  }, [sure]);
  const offerDraw = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'offerDraw' }));

    drawPendingRef.current = true;
    setThinking(true);
    showNote('You offered a draw.');
  }, [showNote]);
  const backToLobby = useCallback(() => {
    setPhase('idle'); setOver(null); setDebrief(null); refreshSummary();
    if (from === 'board') { setFrom('normal'); setWant('turn'); setParams({}, { replace: true }); }
  }, [refreshSummary, from, setParams]);

  const waiting = summary?.open ?? null;
  const inGame = phase === 'playing' || phase === 'over';
  const userTurn = inGame && fen.split(' ')[1] === (color === 'white' ? 'w' : 'b');
  const ahead = lead(fen) * (color === 'white' ? 1 : -1);
  const myClock = color === 'white' ? clock.white : clock.black;
  const theirClock = color === 'white' ? clock.black : clock.white;
  const [, first, , , , no] = start.split(' ');
  const line = sans.map((m, i) => {
    const at = i + (first === 'b' ? 1 : 0), n = Number(no || 1) + Math.floor(at / 2);
    return at % 2 === 0 ? `${n}. ${m}` : i === 0 ? `${n}... ${m}` : m;
  }).join(' ');
  const record = summary?.record;
  const tcs = summary?.timeControls?.length ? summary.timeControls : FALLBACK_TCS;
  const shownElo = summary?.elos?.[tc] ?? summary?.elo ?? null;
  const choose = (id: string) => { setTc(id); if (['5+3', '10+0', '15+10'].includes(id)) setPref('spar.clock', id as '10+0'); };
  const shown = phase === 'over' && look ? look : null;

  const aimed = over ? over.targetThemes.filter((t) => (over.summary.exercised[t] ?? 0) > 0) : [];
  const player = (name: string, ms: number, turn: boolean) => (
    <p className={`spar-clock${turn ? ' on' : ''}${ms < 30000 && inGame ? ' low' : ''}`}><span>{name}</span><b>{fmtClock(ms)}</b></p>
  );
  const choosing = !inGame && (!waiting || fresh);
  const busy = phase === 'connecting';
  const pickLevel = (v: SparLevel) => { setLevel(v); setPref('spar.level', v as never); };
  const starts: Array<{ value: SparFrom; label: string }> = [
    { value: 'normal', label: 'The usual start' }, { value: 'opening', label: 'One of my openings' }, { value: 'endgame', label: 'An ending' },
    ...(board ? [{ value: 'board' as const, label: board.name || 'The position on the board' }] : []),
  ];
  const setup = (
    <div className="spar-setup">
      <Field label="Level" desc={level === 'near' ? 'A little stronger when you win, weaker when you lose.' : 'About that strong. It stays there.'}>
        <Select<SparLevel> value={level} label="Level" disabled={busy} onChange={pickLevel}
          options={[{ value: 'near', label: `Near me${shownElo ? `, ${shownElo}` : ''}` }, ...SPAR_LEVELS.map((n) => ({ value: n, label: String(n) }))]} />
      </Field>
      <Field label="Clock" desc="Minutes, then seconds added for each move.">
        <Segmented value={tc} label="Clock" onChange={choose} disabled={busy} options={tcs.map((t) => ({ value: t.id, label: t.id }))} />
      </Field>
      <Field label="Start from">
        <Select<SparFrom> value={from} label="Start from" disabled={busy} onChange={setFrom} options={starts} />
      </Field>
      {from === 'opening' && (mine?.length
        ? (
          <Field label="Opening">
            <Select value={pick} label="Opening" disabled={busy} onChange={setPick} options={mine.map((o) => ({ value: o.id, label: `${o.name}, as ${sideName(o.color)}` }))} />
          </Field>
        )
        : <p className="ui-muted" role="status">{mine ? 'There are not enough games of yours yet to know your openings.' : 'Reading your openings'}</p>)}
      {from === 'endgame' && (
        <Field label="Kind of ending" desc="You win it or hold it, against Stockfish at this level.">
          <select className="ui-select" aria-label="Kind of ending" value={family} disabled={busy} onChange={(e) => setFamily(e.target.value)}>
            <option value="mixed">Any</option>
            {ENDGAME_GROUPS.map((g) => <optgroup key={g.id} label={g.label}>{familiesOf(g.id).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</optgroup>)}
          </select>
        </Field>
      )}
      {(from === 'normal' || from === 'board') && (
        <Field label="You play">
          <Segmented<SparColor> value={from === 'board' && want === 'turn' ? board!.color : want} label="You play" onChange={setWant} disabled={busy || (from === 'normal' && !!summary?.opening)}
            options={[...(from === 'normal' ? [{ value: 'turn' as const, label: 'In turn' }] : []), { value: 'white', label: 'White' }, { value: 'black', label: 'Black' }]} />
        </Field>
      )}
    </div>
  );
  const shownFen = shown ? shown.fen : inGame ? fen : choosing ? (from === 'board' && board ? board.fen : START_FEN) : waiting?.fen ?? START_FEN;
  const side = inGame ? color : choosing ? (from === 'opening' && chosen ? chosen.color : want !== 'turn' ? want : board && from === 'board' ? board.color : summary?.opening && from === 'normal' ? summary.opening.color : 'white') : waiting?.color ?? 'white';

  return (
    <TrainerLayout
      board={(
        <Board
          fen={shownFen}
          orientation={viewSide(side, flip)}
          lastMove={shown || !inGame ? undefined : lastMove}
          movableColor={phase === 'playing' && userTurn && !thinking ? color : 'none'}
          onMove={onMove}
          shapes={shown ? debriefArrows(shown.fen, shown.yourMove, shown.bestMove) : undefined}
        />
      )}
      strip={<StepBar onFlip={() => setFlip((f) => !f)} />}
      actions={(
        <>
          {!inGame && !choosing && <Button variant="plain" onClick={() => setFresh(true)} disabled={busy}>Start another one</Button>}
          {!inGame && !choosing && <Button className="end" onClick={() => say({ type: 'resume' })} disabled={busy}>{busy ? 'Getting it back' : 'Go on'}</Button>}
          {choosing && waiting && <Button variant="quiet" onClick={() => setFresh(false)} disabled={busy}>Back to my game</Button>}
          {choosing && <Button className="end" onClick={startGame} disabled={busy || (from === 'opening' && !chosen)}>{busy ? 'Starting' : 'Start'}</Button>}
          {phase === 'playing' && (
            <>
              <Button variant={sure ? 'danger' : 'plain'} onClick={resign}>{sure ? 'Yes, resign' : 'Resign'}</Button>
              {sure && <Button variant="quiet" onClick={() => setSure(false)}>No</Button>}
              <Button variant="plain" className="end" onClick={offerDraw} disabled={thinking}>Offer a draw</Button>
            </>
          )}
          {phase === 'over' && over && (
            <>
              <Button variant="plain" onClick={backToLobby}>Close</Button>
              <ButtonLink variant="plain" to={`/games/${over.summary.gameRef}`}>Review it</ButtonLink>
              <Button className="end" onClick={startGame}>Play again</Button>
            </>
          )}
        </>
      )}
    >
      {error && <p className="ui-error">{error}</p>}

      {!inGame && !choosing && waiting && (
        <>
          <p className="ui-prompt">You left a game.</p>
          <p>You are {sideName(waiting.color)} against Stockfish {waiting.engineElo}, after {Math.ceil(waiting.plies / 2)} {waiting.plies > 2 ? 'moves' : 'move'}. {waiting.name ? `${waiting.name}. ` : ''}The clocks have stood still.</p>
          <p className="kv"><span>You <b>{fmtClock(waiting.clock[waiting.color])}</b></span><span>Stockfish <b>{fmtClock(waiting.clock[waiting.color === 'white' ? 'black' : 'white'])}</b></span></p>
        </>
      )}
      {choosing && (
        <>
          <p className="ui-prompt">Play Stockfish{level === 'near' ? ` at ${shownElo ?? 'your level'}` : ` at ${level}`}.</p>
          {waiting && <p>The game you left ends when you start this one.</p>}
          {from === 'normal' && summary?.opening && <p role="status">The next game starts with {summary.opening.name ? `the ${summary.opening.name.replace(/^The /, '')}` : 'one of your problem lines'}, {lineText(summary.opening.path)}. You have {sideName(summary.opening.color)}.</p>}
          {setup}
          {from === 'normal' && <p className="ui-muted">Stockfish steers the game towards what you need to practise.</p>}
          {!!record?.n && <p className="kv"><span>Won <b>{record.w}</b></span><span>Drawn <b>{record.d}</b></span><span>Lost <b>{record.l}</b></span></p>}
          {!!summary?.recent.length && (
            <>
              <h3>Your last games</h3>
              <Rows>
                {summary.recent.map((g) => (
                  <Row key={g.id} to={`/games/${g.gameRef}`} name={`${g.result === 'win' ? 'Won' : g.result === 'loss' ? 'Lost' : 'Drawn'} as ${g.color === 'white' ? 'White' : 'Black'} against ${g.engineElo}`}
                    note={g.targetThemes.length ? `Practised: ${g.targetThemes.map(topic).join(', ')}` : undefined}
                    count={new Date(g.ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} />
                ))}
              </Rows>
            </>
          )}
        </>
      )}

      {inGame && (
        <>
          {player(`Stockfish ${engineElo}`, theirClock, phase === 'playing' && !userTurn)}
          {player('You', myClock, phase === 'playing' && userTurn && !thinking)}
          {title && <p className="ui-muted">{title}</p>}
          {phase === 'playing' && <p className="ui-prompt">{thinking || !userTurn ? 'Stockfish is thinking' : 'Your move.'}</p>}
          {note && <p role="status">{note}</p>}
        </>
      )}

      {phase === 'over' && over && (
        <>
          <Verdict title={ending(over.result, over.reason)}>
            {near && over.near !== false && <p>Stockfish goes {over.summary.eloDelta === 0 ? `on at ${over.summary.engineEloAfter}` : `from ${over.summary.engineEloBefore} to ${over.summary.engineEloAfter}`}.</p>}
            {aimed.length > 0 && <p>It steered towards {aimed.map(topic).join(', ')}.</p>}
          </Verdict>
          {!debrief && over.debriefPending && <p className="ui-muted">Looking at the game</p>}
          {!over.debriefPending && <p className="ui-muted">The game was too short to look at.</p>}
          {debrief && (debrief.positions.length > 0 ? (
            <>
              <h3>Look at these again</h3>
              <div className="ui-rows">
                {debrief.positions.map((p) => (
                  <button key={p.ply} type="button" className={`ui-rowlink${look?.ply === p.ply ? ' sel' : ''}`} aria-pressed={look?.ply === p.ply} onClick={() => setLook(look?.ply === p.ply ? null : p)}>
                    <span className="name">Move {Math.ceil(p.ply / 2)}, {moveName(p.yourMove)}. Better: {moveName(p.bestMove)}</span>
                    <span className="count">{p.severity}</span>
                    <span className="note">{p.oneLine}</span>
                  </button>
                ))}
              </div>
              {debrief.queued > 0 && <p className="ui-muted">{debrief.queued} of them {debrief.queued === 1 ? 'comes' : 'come'} back in My mistakes.</p>}
            </>
          ) : <p>{debrief.note || 'No blunders in this game.'}</p>)}
        </>
      )}

      {inGame && line && (
        <div className="tl-foot">
          <p>{moveName(line)}</p>
          {ahead !== 0 && <p>{ahead > 0 ? 'You are' : 'Stockfish is'} ahead by {na(Math.abs(ahead))} in pieces.</p>}
        </div>
      )}
    </TrainerLayout>
  );
}
