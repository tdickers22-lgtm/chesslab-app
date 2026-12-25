import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import Board from '../components/Board';
import { api, wsUrl } from '../lib/api';
import { moveName, pref, setPref, viewSide } from '../lib/settings';
import { useStudyBusy } from '../lib/studyTracker';
import { themeName } from '../../../shared/puzzleThemes';
import { Button, ButtonLink } from '../ui/Button';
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
}

interface GameOverMsg {
  result: 'win' | 'loss' | 'draw';
  reason: string;
  targetThemes: string[];
  debriefPending: boolean;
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
  const [color, setColor] = useState<'white' | 'black'>('white');
  const [engineElo, setEngineElo] = useState(0);
  const [fen, setFen] = useState(START_FEN);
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
  useEffect(() => () => { wsRef.current?.close(); clearTimeout(noteTimer.current); }, []);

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
        chessRef.current = new Chess();
        drawPendingRef.current = false;
        colorRef.current = msg.color;
        setColor(msg.color);
        setEngineElo(msg.engineElo);
        setFen(START_FEN);
        setSans([]);
        setLastMove(undefined);
        setOver(null);
        setDebrief(null);
        setLook(null); setSure(false);
        setError(null);
        setPhase('playing');
        setThinking(msg.color === 'black');
        syncClock(msg.clock, START_FEN);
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

        try { chessRef.current = new Chess(msg.fen); } catch {  }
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
        setTimeout(refreshSummary, 300);
        break;
      case 'debrief':
        setDebrief(msg);
        break;
      case 'error':
        showNote(msg.message);

        if (drawPendingRef.current) {
          drawPendingRef.current = false;
          setThinking(false);
        }
        break;
    }
  }, [refreshSummary, showNote, syncClock]);

  const startGame = useCallback(() => {
    setError(null);
    setOver(null);
    setDebrief(null);
    const payload = JSON.stringify({ type: 'start', tc: tcRef.current });
    const open = wsRef.current;
    if (open && open.readyState === WebSocket.OPEN) {
      setPhase('connecting');
      open.send(payload);
      return;
    }
    setPhase('connecting');
    const ws = new WebSocket(wsUrl('/ws/coach'));
    wsRef.current = ws;
    ws.onopen = () => ws.send(payload);
    ws.onmessage = (e) => { try { handleMsg(JSON.parse(e.data)); } catch {  } };
    ws.onclose = () => {
      if (wsRef.current === ws) wsRef.current = null;
      if (phaseRef.current === 'playing' || phaseRef.current === 'connecting') {
        setError('The connection was lost, so the game stopped.');
        setPhase('idle');
        setThinking(false);
        refreshSummary();
      }
    };
    ws.onerror = () => {  };
  }, [handleMsg, refreshSummary]);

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
    if (!sure) { setSure(true); return; }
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
  const backToLobby = useCallback(() => { setPhase('idle'); setOver(null); setDebrief(null); refreshSummary(); }, [refreshSummary]);

  const inGame = phase === 'playing' || phase === 'over';
  const userTurn = inGame && fen.split(' ')[1] === (color === 'white' ? 'w' : 'b');
  const ahead = lead(fen) * (color === 'white' ? 1 : -1);
  const myClock = color === 'white' ? clock.white : clock.black;
  const theirClock = color === 'white' ? clock.black : clock.white;
  const line = sans.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m}` : m)).join(' ');
  const record = summary?.record;
  const tcs = summary?.timeControls?.length ? summary.timeControls : FALLBACK_TCS;
  const shownElo = summary?.elos?.[tc] ?? summary?.elo ?? null;
  const choose = (id: string) => { setTc(id); if (['5+3', '10+0', '15+10'].includes(id)) setPref('spar.clock', id as '10+0'); };
  const shown = phase === 'over' && look ? look : null;
  const player = (name: string, ms: number, turn: boolean) => (
    <p className={`spar-clock${turn ? ' on' : ''}${ms < 30000 && inGame ? ' low' : ''}`}><span>{name}</span><b>{fmtClock(ms)}</b></p>
  );
  const setup = (
    <>
      <Segmented value={tc} label="Clock" onChange={choose} disabled={phase === 'connecting'} options={tcs.map((t) => ({ value: t.id, label: t.id }))} />
      <p className="ui-muted spar-note">Minutes, then seconds added for each move.</p>
    </>
  );

  return (
    <TrainerLayout
      board={(
        <Board
          fen={shown ? shown.fen : fen}
          orientation={viewSide(color, flip)}
          lastMove={shown ? undefined : lastMove}
          movableColor={phase === 'playing' && userTurn && !thinking ? color : 'none'}
          onMove={onMove}
          shapes={shown ? debriefArrows(shown.fen, shown.yourMove, shown.bestMove) : undefined}
        />
      )}
      strip={<StepBar onFlip={() => setFlip((f) => !f)} />}
      actions={(
        <>
          {!inGame && <Button className="end" onClick={startGame} disabled={phase === 'connecting'}>{phase === 'connecting' ? 'Starting' : 'Start'}</Button>}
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

      {!inGame && (
        <>
          <p className="ui-prompt">Play Stockfish at {shownElo ?? 'your level'}.</p>
          {summary?.opening && <p role="status">The next game starts with {summary.opening.name ? `the ${summary.opening.name.replace(/^The /, '')}` : 'one of your problem lines'}, {lineText(summary.opening.path)}. You have {summary.opening.color === 'white' ? 'White' : 'Black'}.</p>}
          <p>You take White and Black in turn. It gets a little stronger when you win and weaker when you lose, and it steers the game towards what you need to practise.</p>
          {setup}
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
          {phase === 'playing' && <p className="ui-prompt">{thinking || !userTurn ? 'Stockfish is thinking' : 'Your move.'}</p>}
          {note && <p role="status">{note}</p>}
        </>
      )}

      {phase === 'over' && over && (
        <>
          <Verdict title={`${over.result === 'win' ? 'You won' : over.result === 'loss' ? 'You lost' : 'A draw'}, ${over.reason}.`}>
            <p>Stockfish goes {over.summary.eloDelta === 0 ? `on at ${over.summary.engineEloAfter}` : `from ${over.summary.engineEloBefore} to ${over.summary.engineEloAfter}`}.</p>
            {over.targetThemes.length > 0 && <p>It steered towards {over.targetThemes.map(topic).join(', ')}.</p>}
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
          ) : <p>{debrief.note || 'You made no mistake of that kind.'}</p>)}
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
