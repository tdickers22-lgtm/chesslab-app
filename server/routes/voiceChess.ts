import { execFile } from 'node:child_process';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import express from 'express';
import { Chess } from 'chess.js';
import { beginnerVoiceMove, isVoiceElo, matchVoiceMove, MAX_VOICE_PLIES, MIN_STOCKFISH_ELO } from '../../shared/chess/voiceMoves';
import { answerVoiceQuestion } from '../../shared/chess/voiceQuestions';
import { db } from '../db/index';
import { sharedPool } from '../engine/pool';
import { speechAudio, VOICE_DIR } from '../voice/speaker';
import { openingOf } from '../coach/names';

const router = express.Router();

const saveReview = () => db.prepare(`
  INSERT INTO games (id, end_time, time_class, color, result, result_detail, user_rating,
    opp_rating, opp_name, opening_name, ply_count, pgn, source, rated, kind)
  VALUES (?, ?, 'voice', ?, ?, ?, ?, ?, 'Stockfish', ?, ?, ?, 'voice', 0, 'bot')
  ON CONFLICT(id) DO NOTHING
`);

router.post('/review', async (req, res) => {
  const { id, moves, elo, color, result } = req.body ?? {};
  if (typeof id !== 'string' || !/^[a-z0-9-]{8,64}$/i.test(id) || !Array.isArray(moves) ||
      moves.length < 2 || moves.length > MAX_VOICE_PLIES || !moves.every(m => typeof m === 'string' && m.length < 12) ||
      !isVoiceElo(elo) || !['w', 'b'].includes(color)) {
    return res.status(400).json({ error: 'Invalid saved game.' });
  }
  const board = new Chess();
  try { for (const move of moves) board.move(move, { strict: true }); }
  catch { return res.status(400).json({ error: 'The saved move sequence is invalid.' }); }
  const outcome = board.isCheckmate() ? (board.turn() === color ? 'loss' : 'win')
    : board.isDraw() ? 'draw' : result === 'You resigned.' ? 'loss'
      : moves.length === MAX_VOICE_PLIES ? 'abandoned' : null;
  if (!outcome) return res.status(400).json({ error: 'Finish the game before opening Game Review.' });

  const latest = db.prepare(`SELECT user_rating FROM rated_games WHERE time_class = 'rapid'
    AND user_rating > 0 ORDER BY end_time DESC LIMIT 1`).get() as { user_rating: number } | undefined;
  const engine = `Stockfish (${elo})`;
  board.setHeader('Event', 'ChessLab Voice Chess');
  board.setHeader('White', color === 'w' ? 'You' : engine);
  board.setHeader('Black', color === 'b' ? 'You' : engine);
  board.setHeader('Result', outcome === 'draw' ? '1/2-1/2' : outcome === 'abandoned' ? '*'
    : (outcome === 'win') === (color === 'w') ? '1-0' : '0-1');
  const reason = board.isCheckmate() ? 'Checkmate' : outcome === 'draw' ? 'Draw'
    : outcome === 'loss' ? 'Resigned' : 'Move limit';
  const gameId = `voice-${id}`;
  saveReview().run(gameId, Math.floor(Date.now() / 1000), color === 'w' ? 'white' : 'black', outcome,
    reason, latest?.user_rating ?? null, elo, await openingOf(board.history()).catch(() => null), moves.length, board.pgn());
  res.json({ id: gameId });
});

const run = promisify(execFile);
const model = process.env.CHESSLAB_VOICE_MODEL ?? path.join(VOICE_DIR, 'ggml-base.en.bin');
let transcribing = false;

router.get('/availability', async (_req, res) => {
  try {
    await access(model);
    await run('ffmpeg', ['-version'], { timeout: 3000 });
    await run('whisper-cli', ['--help'], { timeout: 3000 }).catch(error => {

      if (typeof error.code !== 'number' || !String(error.stderr).includes('--model')) throw error;
    });
    await speechAudio('Your move.');
    res.json({ ready: true });
  } catch { res.json({ ready: false }); }
});

router.post('/say', async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text || text.length > 360) return res.status(400).json({ error: 'Invalid speech text.' });
  try {
    const wav = await speechAudio(text);
    res.type('audio/wav').send(wav);
  } catch {
    res.status(503).json({ error: 'The local voice is unavailable.' });
  }
});

router.post('/transcribe', express.raw({ type: 'application/octet-stream', limit: '1mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'No audio was received.' });
  const format = req.body.subarray(4, 8).toString('ascii') === 'ftyp' ? 'mov'
    : req.body.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) ? 'matroska'
    : req.body.subarray(0, 4).toString('ascii') === 'RIFF' && req.body.subarray(8, 12).toString('ascii') === 'WAVE' ? 'wav' : undefined;
  if (!format) return res.status(415).json({ error: 'The recording format is unsupported.' });
  if (transcribing) return res.status(429).json({ error: 'The microphone processor is busy. Try again.' });
  transcribing = true;
  let dir: string | undefined;
  try {
    dir = await mkdtemp(path.join(tmpdir(), 'chesslab-voice-'));
    const input = path.join(dir, 'recording');
    const wav = path.join(dir, 'move.wav');
    await writeFile(input, req.body);
    await run('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '1', '-protocol_whitelist', 'file', '-f', format, '-i', input, '-vn', '-t', '12', '-ac', '1', '-ar', '16000', wav], { timeout: 5000 });
    const { stdout } = await run('whisper-cli', [
      '-m', model, '-f', wav, '-l', 'en', '-t', '2', '-ng', '-nt', '-np', '-nf', '-bs', '1', '-bo', '1',
      '--prompt', 'Chess move notation: c4, dxc4, Nf3, knight to f3, e takes d five, castle short, repeat. Position questions: Do I have a bishop on g4? What is on e5?',
    ], { timeout: 20000 });
    res.json({ transcript: stdout.trim() });
  } catch (error) {
    console.error('[voice-chess]', error instanceof Error ? error.message.split('\n')[0] : error);
    res.status(503).json({ error: 'Speech recognition could not read that recording. Try again.' });
  } finally {
    transcribing = false;
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

router.post('/turn', async (req, res) => {
  const { moves, elo, color, speech, move } = req.body ?? {};
  if (!Array.isArray(moves) || moves.length >= MAX_VOICE_PLIES || !moves.every(m => typeof m === 'string' && m.length < 12) ||
      !isVoiceElo(elo) || !['w', 'b'].includes(color) ||
      (speech !== undefined && (typeof speech !== 'string' || speech.length > 200)) ||
      (move !== undefined && (speech !== undefined || typeof move !== 'string' || !move.trim() || move.length > 24))) {
    return res.status(400).json({ error: 'Invalid game or rating.' });
  }
  const board = new Chess();
  try { for (const move of moves) board.move(move, { strict: true }); }
  catch { return res.status(400).json({ error: 'The saved move sequence is invalid.' }); }
  let player: string | null = null;
  let opponent: string | null = null;
  if (!board.isGameOver() && (speech !== undefined || move !== undefined)) {
    if (board.turn() !== color) return res.status(409).json({ error: 'It is the engine’s turn.' });
    const answer = speech === undefined ? null : answerVoiceQuestion(board, color, speech);
    if (answer) return res.json({ prompt: answer });
    const choices = matchVoiceMove(board, speech ?? move);
    if (choices.length !== 1) {
      const prompt = move === undefined
        ? choices.length > 1 ? 'Say the starting square and the destination.' : 'I didn’t hear a legal move. Please say it again.'
        : choices.length > 1 ? 'Enter the starting square and destination, for example b1c3.' : 'That move is not legal in this position.';
      return res.json({ prompt });
    }
    player = board.move(choices[0]).san;
  }
  try {
    if (!board.isGameOver() && board.history().length < MAX_VOICE_PLIES && board.turn() !== color) {
      const beginner = beginnerVoiceMove(board, elo);
      opponent = beginner ? board.move(beginner).san : await sharedPool().with(async engine => {
        engine.setOption('UCI_Elo', Math.max(elo, MIN_STOCKFISH_ELO));
        engine.setOption('UCI_LimitStrength', 'true');
        try {
          const [{ bestMove }] = await engine.evaluate(board.fen(), { depth: 10, movetime: 550, useSelectedMove: true });
          return board.move({ from: bestMove.slice(0, 2), to: bestMove.slice(2, 4), promotion: bestMove[4] }).san;
        } finally {
          engine.setOption('UCI_LimitStrength', 'false');
        }
      });
    }
    const checkmate = board.isCheckmate();
    const draw = board.isDraw();
    const result = checkmate ? (board.turn() === color ? 'Checkmate. Stockfish wins.' : 'Checkmate. You win.')
      : draw ? 'Draw.' : board.history().length >= MAX_VOICE_PLIES ? 'Game ended at the move limit.' : null;
    const score = checkmate ? (board.turn() === color ? 0 : 1) : draw ? 0.5 : undefined;
    res.json({ moves: board.history(), player, opponent, result, score });
  } catch {
    res.status(503).json({ error: 'Stockfish could not move. Try again.' });
  }
});
export default router;
