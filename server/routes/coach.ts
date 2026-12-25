import { Router } from 'express';
import type { WebSocket } from 'ws';
import type { IncomingMessage } from 'http';
import { db } from '../db/index';
import { nextSpar } from '../repertoire/problems';
import { CoachSession, currentCoachElo, coachRecord, coachElos, TIME_CONTROLS, DEFAULT_TC } from '../coach/coach';

const router = Router();

router.get('/status', (_req, res) => res.json({ module: 'coach', ready: true, elo: Math.round(currentCoachElo()) }));

router.get('/summary', (_req, res) => {
  const record = coachRecord();
  const recent = (db.prepare(`SELECT id, ts, color, result, engine_elo, target_themes, moves, analyzed
    FROM coach_games WHERE result IN ('win','draw','loss') ORDER BY id DESC LIMIT 12`).all() as any[])
    .map((r) => ({
      id: r.id,
      gameRef: `coach-${r.id}`,
      ts: r.ts,
      color: r.color,
      result: r.result,
      engineElo: r.engine_elo,
      targetThemes: JSON.parse(r.target_themes || '[]'),
      plies: r.moves ? r.moves.split(' ').filter(Boolean).length : 0,
      analyzed: r.analyzed,
    }));
  const timeControls = Object.entries(TIME_CONTROLS).map(([id, t]) => ({ id, label: t.label, base: t.base, inc: t.inc }));
  res.json({ elo: Math.round(currentCoachElo()), elos: coachElos(), defaultTc: DEFAULT_TC, timeControls, record, recent, opening: nextSpar() });
});

export function coachWsHandler(ws: WebSocket, _req: IncomingMessage) {
  let session: CoachSession | null = null;

  ws.on('message', async (raw) => {
    let msg: any;
    try { msg = JSON.parse(String(raw)); } catch { return ws.send(JSON.stringify({ type: 'error', message: 'invalid JSON' })); }
    try {
      switch (msg?.type) {
        case 'start':
          if (session && !session.finished) return ws.send(JSON.stringify({ type: 'error', message: 'a game is already in progress' }));
          session?.destroy();
          session = new CoachSession(ws);
          await session.start(typeof msg.tc === 'string' ? msg.tc : undefined);
          break;
        case 'move':
          if (!session) return ws.send(JSON.stringify({ type: 'error', message: 'no game, send start first' }));
          await session.userMove(String(msg.uci ?? ''));
          break;
        case 'resign':
          session?.resign();
          break;
        case 'offerDraw':
          if (session) await session.offerDraw();
          break;
        default:
          ws.send(JSON.stringify({ type: 'error', message: `unknown message type: ${msg?.type}` }));
      }
    } catch (err) {
      console.error('[coach] ws message failed:', err);
      try { ws.send(JSON.stringify({ type: 'error', message: 'internal coach error' })); } catch {  }
    }
  });

  ws.on('close', () => { session?.destroy(); session = null; });
  ws.on('error', () => { session?.destroy(); session = null; });
}

export default router;
