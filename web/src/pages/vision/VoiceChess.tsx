import { bottomSide, pref } from '../../lib/settings';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Chess } from 'chess.js';
import { isVoiceElo } from '../../../../shared/chess/voiceMoves';
import type { BlindfoldScore } from '../../../../shared/chess/blindfoldRating';
import { SITE } from '../../../../shared/where';
import Board from '../../components/Board';
import VoiceSetup from '../../components/VoiceSetup';
import { api, newClientId } from '../../lib/api';
import { blindfoldRatingText, readBlindfoldRatings, recordBlindfoldResult } from '../../lib/blindfoldRatings';
import { spokenSan } from './common';
import { canUseVoiceAudio, VoiceAudio, VoicePlayback } from './voiceAudio';
import { Button } from '../../ui/Button';
import { Page, usePageBar } from '../../ui/Page';
import { StepBar } from '../../ui/StepBar';
import TrainerLayout from '../../ui/TrainerLayout';
import SquareBoard from './SquareBoard';
import '../vision.css';

type Color = 'w' | 'b';

type Game = { id: string; elo: number; color: Color; moves: string[]; result: string | null; rated?: boolean; kept?: boolean };
type Turn = { moves: string[]; result: string | null; player: string | null; opponent: string | null; prompt?: string; score?: BlindfoldScore };
type MoveInput = { speech: string } | { move: string };
type Phase = 'ready' | 'opening microphone' | 'listening' | 'hearing you' | 'thinking' | 'speaking';
const STORAGE = 'chesslab-voice-games-v1';
const spokenMove = (san: string) => spokenSan(san).replace(/^pawn to /, '');

function savedGames(): Game[] {
  try { return JSON.parse(localStorage.getItem(STORAGE) ?? '[]') as Game[]; } catch { return []; }
}

function Replay({ game, close }: { game: Game; close: () => void }) {
  const [ply, setPly] = useState(game.moves.length);
  const [openingReview, setOpeningReview] = useState(false);
  const [reviewError, setReviewError] = useState(false);
  const navigate = useNavigate();
  const reviewRequest = useRef<AbortController | null>(null);
  useEffect(() => () => reviewRequest.current?.abort(), []);
  const openReview = async () => {
    if (reviewRequest.current) return;
    const request = new AbortController();
    reviewRequest.current = request;
    setOpeningReview(true);
    setReviewError(false);
    try {
      const { id } = await api<{ id: string }>('/voice-chess/review', { json: game, signal: request.signal });
      if (!request.signal.aborted) navigate(`/games/${encodeURIComponent(id)}`);
    } catch {
      if (!request.signal.aborted) setReviewError(true);
    } finally {
      reviewRequest.current = null;
      if (!request.signal.aborted) setOpeningReview(false);
    }
  };
  const board = new Chess();
  for (const move of game.moves.slice(0, ply)) board.move(move);
  const last = board.history({ verbose: true }).at(-1);
  const change = game.rated ? readBlindfoldRatings().changes.get(game.id) : undefined;
  const download = () => {
    const score = new Chess();
    const engine = 'Stockfish ' + game.elo;
    score.setHeader('White', game.color === 'w' ? 'You' : engine);
    score.setHeader('Black', game.color === 'b' ? 'You' : engine);
    for (const move of game.moves) score.move(move);
    score.setHeader('Result', game.result === 'Draw.' ? '1/2-1/2' :
      game.result?.includes('wins') || game.result?.includes('You win') || game.result?.includes('resigned')
        ? ((game.result?.includes('You win') ? game.color === 'w' : game.color === 'b') ? '1-0' : '0-1') : '*');
    const url = URL.createObjectURL(new Blob([score.pgn()], { type: 'application/x-chess-pgn' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'chesslab-blindfold.pgn';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  usePageBar(null, 'an earlier game');
  return (
    <TrainerLayout
      board={<Board fen={board.fen()} orientation={bottomSide(game.color === 'w' ? 'white' : 'black')} lastMove={last && [last.from, last.to]} />}
      strip={<StepBar at={ply} end={game.moves.length} onGo={setPly} />}
      actions={(
        <>
          <Button variant="quiet" onClick={close}>Back</Button>
          <Button variant="plain" onClick={download}>Save the PGN</Button>
          {game.moves.length >= 2 && <Button className="end" onClick={() => void openReview()} disabled={openingReview}>{openingReview ? 'Opening' : 'Review it'}</Button>}
        </>
      )}
    >
      <p className="ui-prompt">{game.result}</p>
      <p>Against Stockfish {game.elo}, as {game.color === 'w' ? 'White' : 'Black'}.</p>
      {change && <p>{blindfoldRatingText(change)}</p>}
      {reviewError && <p role="alert" className="ui-error">The review could not be opened. Try again.</p>}
      <p className="voice-score" aria-label="Moves">{game.moves.map((move, i) => (
        <span key={i}>{i % 2 === 0 ? `${i / 2 + 1}. ` : ''}<a href="#" className={ply === i + 1 ? 'at' : ''} aria-current={ply === i + 1 || undefined} onClick={(e) => { e.preventDefault(); setPly(i + 1); }}>{move}</a> </span>
      ))}</p>
    </TrainerLayout>
  );
}

export default function VoiceChess() {
  const navigate = useNavigate();
  const [games, setGames] = useState(savedGames);
  const [game, setGame] = useState<Game | null>(() => games.find(g => !g.result) ?? games[0] ?? null);
  const [elo, setElo] = useState('1500');
  const [rated, setRated] = useState(true);
  const [color, setColor] = useState<Color>('w');
  const [phase, setPhase] = useState<Phase>('ready');
  const [replay, setReplay] = useState<Game | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [micOn, setMicOn] = useState(false);
  const [showBoard, setShowBoard] = useState(false);
  const [typedMove, setTypedMove] = useState('');
  const [caption, setCaption] = useState('');
  const [audioError, setAudioError] = useState(false);
  const audio = useRef<VoiceAudio | null>(null);
  const speaker = useRef<VoicePlayback | null>(null);
  const playbackBlocked = useRef(false);
  const lastReply = useRef(game && !game.result && game.moves.length ? spokenMove(game.moves.at(-1)!) + '.' : '');
  const operation = useRef<AbortController | null>(null);
  const current = useRef(game);
  const history = useRef(games);
  const generation = useRef(0);
  const talking = useRef(false);
  const [talks, setTalks] = useState(false);
  const resigning = useRef(false);
  const [sure, setSure] = useState(false);
  const moves = game?.moves;
  const position = useMemo(() => {
    if (!moves) return null;
    try {
      const board = new Chess();
      for (const move of moves) board.move(move);
      return { fen: board.fen(), last: board.history({ verbose: true }).at(-1) };
    } catch { return null; }
  }, [moves]);

  useEffect(() => {
    const abort = new AbortController();
    api<{ ready: boolean }>('/voice-chess/availability', { signal: abort.signal })
      .then(info => setAvailable(info.ready))
      .catch(() => { if (!abort.signal.aborted) setAvailable(false); });
    return () => {
      abort.abort();
      ++generation.current;
      operation.current?.abort();
      operation.current = null;
      audio.current?.close();
      audio.current = null;
      speaker.current?.close();
      speaker.current = null;
    };
  }, []);

  useEffect(() => {
    let gone = false;
    void (async () => {
      for (const g of history.current.filter((x) => x.result && !x.kept && x.moves.length >= 2)) {
        try { await api('/voice-chess/review', { json: g }); } catch (e) { if (/^400/.test((e as Error).message)) { mark(g.id); continue; } return; }
        if (gone) return;
        mark(g.id);
      }
    })();
    return () => { gone = true; };
  }, [game?.id, game?.result]);
  function mark(id: string) {
    history.current = history.current.map((g) => (g.id === id ? { ...g, kept: true } : g));
    if (current.current?.id === id) current.current = { ...current.current, kept: true };
    try { localStorage.setItem(STORAGE, JSON.stringify(history.current)); } catch {  }
  }

  function save(next: Game, score?: BlindfoldScore) {
    const saved = [next, ...history.current.filter(g => g.id !== next.id)].slice(0, 40);
    current.current = next;
    history.current = saved;
    setGame(next);
    setGames(saved);
    try {
      localStorage.setItem(STORAGE, JSON.stringify(saved));
      if (next.rated && next.result && score !== undefined) recordBlindfoldResult(next.id, next.elo, score);
    }
    catch { setError('Game history could not be saved on this device.'); }
  }

  function stopMic() {
    ++generation.current;
    const session = audio.current;
    audio.current = null;
    resigning.current = false;
    session?.close();
    setMicOn(false);
    if (!operation.current) setPhase('ready');
  }

  function unlockSpeaker(nextText?: string) {
    speaker.current ??= new VoicePlayback();
    speaker.current.unlock(nextText);
    playbackBlocked.current = false;
    setAudioError(false);
  }

  function cutIn() {
    if (!talking.current) return;
    operation.current?.abort();
    operation.current = null;
    talking.current = false;
    setTalks(false);
  }

  async function reply(text: string, signal: AbortSignal, visible = text) {
    if (signal.aborted) return;
    setCaption(visible);
    lastReply.current = text;
    if (!speaker.current || playbackBlocked.current) return;
    talking.current = true;
    setTalks(true);
    try {
      await speaker.current.say(text, signal, () => setPhase('speaking'));

      if (audio.current && !signal.aborted) await new Promise(resolve => setTimeout(resolve, 200));
    } catch {
      if (!signal.aborted) {
        playbackBlocked.current = true;
        setAudioError(true);
      }
    } finally {
      if (!signal.aborted) { talking.current = false; setTalks(false); }
    }
  }

  async function act(work: (signal: AbortSignal) => Promise<void>, initialPhase: Phase = 'thinking') {
    if (operation.current) return;
    const request = new AbortController();
    operation.current = request;
    setError('');
    setPhase(initialPhase);
    audio.current?.hush();
    try {
      await work(request.signal);
    } catch {
      if (!request.signal.aborted) setError('The game couldn’t continue. Try the move again.');
    } finally {
      if (operation.current === request) {
        operation.current = null;
        if (current.current?.result) stopMic();
        else {
          audio.current?.listen();
          setPhase(audio.current ? 'listening' : 'ready');
        }
      }
    }
  }

  async function playTurn(game: Game, input: MoveInput | undefined, signal: AbortSignal) {
    const next = await api<Turn>('/voice-chess/turn', { json: { ...game, ...input }, signal });
    if (signal.aborted) return;
    if (next.prompt) {
      await reply(next.prompt, signal);
      return;
    }
    save({ ...game, moves: next.moves, result: next.result }, next.score);
    setTypedMove('');
    const message = [next.opponent ? spokenMove(next.opponent) + '.' : null, next.result].filter(Boolean).join(' ');
    const visible = [next.opponent ? 'Stockfish played ' + next.opponent + '.' : null, next.result].filter(Boolean).join(' ');
    await reply(message || 'Your move.', signal, visible || 'Your move.');
  }

  async function handleClip(clip: ArrayBuffer) {
    const session = audio.current;
    const activeGame = current.current;
    if (!session || !activeGame || activeGame.result) return;
    await act(async signal => {
      let speech: string;
      try { speech = await session.transcribe(clip); }
      catch {
        if (audio.current === session) await reply('I missed that. Could you say it again?', signal);
        return;
      }
      if (audio.current !== session || signal.aborted) return;
      const command = speech.toLowerCase().replace(/[,.!?]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!command || /^(?:(?:um+|uh+|hmm+|wait|okay|ok)\s*)+$/.test(command)) return;

      if (resigning.current && /^(?:yes|confirm(?: resignation)?|resign)$/i.test(command)) {
        resigning.current = false;
        save({ ...activeGame, result: 'You resigned.' }, 0);
        await reply('You resigned. The game is saved for replay.', signal);
        return;
      }
      if (resigning.current && /^(?:no|keep playing|cancel|never mind)$/.test(command)) {
        resigning.current = false;
        await reply('Okay. Your move.', signal);
        return;
      }
      resigning.current = false;
      if (/^(?:i resign|resign|end (?:the )?game)(?: please)?$/.test(command)) {
        resigning.current = true;
        await reply('Say confirm resignation to end the game, or keep playing.', signal);
        return;
      }
      if (/^(?:repeat(?: that| your last move)?|say that again|what was your last move|what did you play)(?: please)?$/.test(command)) {
        const last = activeGame.moves.at(-1);
        await reply(last ? 'I played ' + spokenMove(last) + '.' : 'You have the first move.', signal);
        return;
      }
      if (/^what (?:was my last move|did i play)$/.test(command)) {
        const last = activeGame.moves.at(-2);
        await reply(last ? 'You played ' + spokenMove(last) + '.' : 'You have the first move.', signal);
        return;
      }
      if (/^(?:take (?:that|it) back|take back|undo(?: that| my last move)?)$/.test(command)) {
        if (activeGame.moves.length < 2) await reply('You haven’t played a move yet.', signal);
        else {
          save({ ...activeGame, rated: false, moves: activeGame.moves.slice(0, -2) });
          await reply(activeGame.rated ? 'I took back both moves. This is now a practice game.' : 'I took back both moves. Your turn.', signal);
        }
        return;
      }
      if (/^(?:help|what can i say)$/.test(command)) {
        await reply('Say a move or ask what’s on a square. You can also say repeat, take back, or resign.', signal);
        return;
      }

      await playTurn(activeGame, { speech }, signal);
    });
  }

  async function openMicrophone(signal: AbortSignal) {
    const run = ++generation.current;
    try {
      const session = await VoiceAudio.open(
        clip => { if (generation.current === run) void handleClip(clip); },
        activity => {
          if (generation.current === run && !operation.current) setPhase(activity === 'speech' ? 'hearing you' : 'listening');
        },
        () => {
          if (generation.current !== run) return;
          stopMic();
          setError('The microphone disconnected. You can keep playing by typing.');
        },
      );
      if (generation.current !== run || signal.aborted) { session.close(); return false; }
      audio.current = session;
      setMicOn(true);
      return true;
    } catch (failure) {
      if (!signal.aborted && generation.current === run) setError(failure instanceof DOMException && failure.name === 'NotAllowedError'
        ? 'Microphone access is blocked. You can still type moves.'
        : 'The microphone could not start. You can still type moves.');
      return false;
    }
  }

  function startGame(withMic: boolean) {
    const opponent = rated ? readBlindfoldRatings().rating : Number(elo);
    if (operation.current || !isVoiceElo(opponent)) return;
    unlockSpeaker();
    setCaption('');
    setShowBoard(false);
    setTypedMove('');
    setSure(false);
    resigning.current = false;
    lastReply.current = '';
    const next = { id: newClientId(), moves: [], result: null, color, elo: opponent, rated };
    void act(async signal => {
      if (withMic) await openMicrophone(signal);
      if (signal.aborted) return;
      setPhase('thinking');
      try { await playTurn(next, undefined, signal); }
      catch (failure) {
        if (!signal.aborted) stopMic();
        throw failure;
      }
    }, withMic ? 'opening microphone' : 'thinking');
  }

  function resumeMic() {
    if (operation.current) return;
    unlockSpeaker();
    void act(async signal => {
      if (!await openMicrophone(signal)) return;
      const last = current.current?.moves.at(-1);
      await reply(last ? 'I played ' + spokenMove(last) + '. Your move.' : 'Your move.', signal);
    }, 'opening microphone');
  }

  function submitMove(text: string) {
    const activeGame = current.current;
    const move = text.trim();
    cutIn();
    if (!activeGame || activeGame.result || !move || operation.current) return;
    if (!audioError) unlockSpeaker();
    resigning.current = false;
    setSure(false);
    void act(signal => playTurn(activeGame, { move }, signal));
  }

  function repeatReply() {
    if (!lastReply.current || operation.current) return;
    unlockSpeaker(lastReply.current);
    void act(signal => reply(lastReply.current, signal, caption || lastReply.current));
  }

  const supported = canUseVoiceAudio();
  const active = game && !game.result;
  const waiting = phase === 'opening microphone' || phase === 'thinking' || phase === 'speaking';

  const held = waiting && !talks;
  const canStart = !waiting && (rated || isVoiceElo(Number(elo)));
  const ratings = readBlindfoldRatings();
  const orientation = game?.color === 'b' ? 'black' : 'white';
  const analysisQuery = position ? new URLSearchParams({ fen: position.fen, orientation, from: 'voice' }) : null;
  const finished = games.filter(item => item.result);

  const typeOnly = !supported || available === false;
  const setupFeedback = (!supported || available !== true || waiting) && <>
    {typeOnly && <p>{SITE ? 'Saying your moves needs the ChessLab app on a Mac.' : 'The microphone cannot be used here.'}</p>}
    {available === null && supported && <p role="status">Getting the voice ready</p>}
    {waiting && <p role="status">{phase === 'opening microphone' ? 'Opening the microphone' : 'Starting the game'}</p>}
  </>;
  if (replay) return <Replay key={replay.id} game={replay} close={() => setReplay(null)} />;

  const practice = () => { if (game?.rated) save({ ...game, rated: false }); };
  if (active) {
    return (
      <TrainerLayout
        board={showBoard && position
          ? <Board fen={position.fen} orientation={bottomSide(orientation)} movableColor={held ? 'none' : orientation}
            lastMove={position.last && [position.last.from, position.last.to]}
            onMove={(from, to, promotion) => submitMove(from + to + (promotion ?? ''))} />
          : <SquareBoard orientation={bottomSide(orientation)} coords />}
        strip={position && <Button variant="quiet" size="sm" disabled={held && !!game.rated} aria-expanded={showBoard} onClick={() => { practice(); setShowBoard((v) => !v); }}>{showBoard ? 'Hide the pieces' : 'Show the pieces'}</Button>}
        actions={(
          <>
            <Button variant={sure ? 'danger' : 'quiet'} disabled={held} onClick={() => { if (!sure && pref('spar.askResign')) { setSure(true); return; } setSure(false); cutIn(); stopMic(); save({ ...game, result: 'You resigned.' }, 0); }}>{sure ? 'Yes, resign' : 'Resign'}</Button>
            {sure && <Button variant="quiet" onClick={() => setSure(false)}>No</Button>}
            {micOn ? <Button variant="plain" className="end" onClick={stopMic}>Stop the microphone</Button>
              : !typeOnly && <Button variant="plain" className="end" disabled={waiting || !supported || !available} onClick={resumeMic}>Use the microphone</Button>}
          </>
        )}
      >
        <p className="ui-muted">{game.rated ? 'Rated' : 'Practice'}, you are {game.color === 'w' ? 'White' : 'Black'} against Stockfish {game.elo}.</p>
        <p className="ui-prompt" role="status">{phase === 'ready' ? 'Your move.' : phase === 'hearing you' ? 'Hearing you' : phase.charAt(0).toUpperCase() + phase.slice(1)}</p>
        <p aria-live="polite">{caption || (game.moves.at(-1) ? `Stockfish played ${game.moves.at(-1)}.` : '')}</p>
        {error && <p role="alert" className="ui-error">{error}</p>}
        {audioError && <p role="alert" className="ui-error">The sound did not play. Press Say it again.</p>}
        <form className="blind-move-form" onSubmit={event => { event.preventDefault(); submitMove(typedMove); }}>
          <input aria-label="Type a move" value={typedMove} onChange={event => setTypedMove(event.target.value)} placeholder="dxc4, then Enter" maxLength={24} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          <Button type="submit" variant="plain" disabled={held || !typedMove.trim()}>Play</Button>
        </form>
        <p className="ui-row">
          {lastReply.current && <Button variant="plain" size="sm" disabled={waiting} onClick={repeatReply}>Say it again</Button>}
          {analysisQuery && <Button variant="plain" size="sm" disabled={held && !!game.rated} onClick={() => { practice(); navigate(`/games/board?${analysisQuery}`); }}>Analyse the position</Button>}
        </p>
        {micOn && <p className="ui-muted">Say a move, or ask what stands on a square. You can also say repeat, take back or resign.</p>}
        {game.rated && <p className="ui-muted">Showing the pieces, analysing or taking back a move turns it into a practice game.</p>}
      </TrainerLayout>
    );
  }
  return (
    <Page>
      {error && <p role="alert" className="ui-error">{error}</p>}
      <p>{typeOnly ? 'You type your moves and hear the replies.' : 'You say your moves and hear the replies.'} The pieces stay hidden until you ask for them.</p>
      <VoiceSetup rated={rated} setRated={setRated} rating={ratings.rating} elo={elo} setElo={setElo} color={color} setColor={setColor} feedback={setupFeedback}>
        {typeOnly ? <Button disabled={!canStart} onClick={() => startGame(false)}>Start</Button> : <>
          <Button disabled={!canStart || !available} onClick={() => startGame(true)}>Start</Button>
          <Button variant="plain" disabled={!canStart} onClick={() => startGame(false)}>Start, I type my moves</Button>
        </>}
      </VoiceSetup>
      {!SITE && <p className="ui-muted">On a phone without internet it works too: <a href="/offline/">open the offline version</a>.</p>}
      {!!finished.length && (
        <section aria-label="Earlier games">
          <h2>Earlier games</h2>
          <div className="ui-rows">
            {finished.map(item => {
              const change = ratings.changes.get(item.id);
              const moveCount = Math.ceil(item.moves.length / 2);
              return (
                <button key={item.id} type="button" className="ui-rowlink" onClick={() => setReplay(item)}>
                  <span className="name">{item.result}</span>
                  <span className="count">{moveCount} {moveCount === 1 ? 'move' : 'moves'}</span>
                  <span className="note">{item.color === 'w' ? 'White' : 'Black'} against {item.elo}{change ? `. ${blindfoldRatingText(change)}` : ''}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </Page>
  );
}
