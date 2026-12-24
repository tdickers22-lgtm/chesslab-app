import './db/boot-restore';
import './db/uri-env';

import express from 'express';
import { createServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import path from 'path';
import { fileURLToPath } from 'url';
import type { IncomingMessage } from 'http';

import puzzlesRouter from './routes/puzzles';
import blindRouter from './routes/blind';
import gamesRouter from './routes/games';
import coachRouter, { coachWsHandler } from './routes/coach';
import coursesRouter from './routes/courses';
import modelRouter from './routes/model';
import syncRouter, { startAutoSync } from './routes/sync';
import visionRouter from './routes/vision';
import planRouter from './routes/plan';
import sessionRouter from './routes/session';
import progressRouter from './routes/progress';
import repertoireRouter from './routes/repertoire';
import tablebaseRouter from './routes/tablebase';
import analysisRouter from './routes/analysis';
import backupRouter from './routes/backup';
import importRouter, { recoverOrphanedImports } from './routes/import';
import chatRouter from './routes/chat';
import rushRouter from './routes/rush';
import nemesisRouter from './routes/nemesis';
import clockRouter from './routes/clock';
import transferRouter from './routes/transfer';
import mastersRouter from './routes/masters';
import healthRouter from './routes/health';
import pocketRouter from './routes/pocket';
import voiceChessRouter from './routes/voiceChess';
import studyRouter from './routes/study';
import { listenHost, listenPort } from './net/listen';
import { db } from './db/index';
import { killAllEngines } from './engine/uci';
import { runMigrations } from './db/migrate';
import { scheduleBackups } from './db/backup';
import { ensureStudyBackfill } from './model/study';
import { loadFeatures, mountFeatures, bootFeatures, stopFeatures, featureWsHandlers } from './features/loader';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = listenPort();
const HOST = listenHost();

process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason));
process.on('uncaughtException', (err) => console.error('[uncaughtException]', err));

const app = express();

if (process.env.CHESSLAB_EDITION === 'app') {
  const mine = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
  app.use((req, res, next) => { if (mine.has(req.headers.host ?? '')) next(); else res.sendStatus(403); });
}
app.use(express.json({ limit: '10mb' }));

app.use('/api/puzzles', puzzlesRouter);
app.use('/api/blind', blindRouter);
app.use('/api/games', gamesRouter);
app.use('/api/coach', coachRouter);
app.use('/api/courses', coursesRouter);
app.use('/api/model', modelRouter);
app.use('/api/sync', syncRouter);
app.use('/api/vision', visionRouter);
app.use('/api/voice-chess', voiceChessRouter);
app.use('/api/plan', planRouter);
app.use('/api/session', sessionRouter);
app.use('/api/progress', progressRouter);
app.use('/api/repertoire', repertoireRouter);
app.use('/api/tablebase', tablebaseRouter);
app.use('/api/analysis', analysisRouter);
app.use('/api/backup', backupRouter);
app.use('/api/import', importRouter);
app.use('/api/chat', chatRouter);
app.use('/api/rush', rushRouter);
app.use('/api/nemesis', nemesisRouter);
app.use('/api/clock', clockRouter);
app.use('/api/transfer', transferRouter);
app.use('/api/masters', mastersRouter);
app.use('/api/health', healthRouter);
app.use('/api/pocket', pocketRouter);
app.use('/api/study', studyRouter);

try {
  await loadFeatures();
  mountFeatures(app);
} catch (err) {
  console.error('[features] fatal in strict mode:', err);
  process.exit(1);
}

for (const folder of ['wasm', 'standard_fonts']) {
  app.use(`/pdfjs/${folder}`, express.static(path.resolve(__dirname, '../node_modules/pdfjs-dist', folder)));
}
const dist = path.resolve(__dirname, '../web/dist');
const index = path.join(dist, 'index.html');

app.get('/books', (_req, res) => res.sendFile('index.html', { root: path.dirname(index), headers: { 'Cache-Control': 'no-cache' } }));
app.use(express.static(dist, {
  setHeaders(res, file) {
    if (file === index) res.setHeader('Cache-Control', 'no-cache');
  },
}));
app.use(['/assets', '/books', '/pdfjs'], (_req, res) => res.sendStatus(404));
app.get(/^\/(?!api|ws).*/, (_req, res) => res.sendFile('index.html', { root: path.dirname(index), headers: { 'Cache-Control': 'no-cache' } }));

const server = createServer(app);

const wsHandlers: Record<string, (ws: WebSocket, req: IncomingMessage) => void> = {
  ...featureWsHandlers(),
  '/ws/coach': coachWsHandler,
};
const wss = new WebSocketServer({ server });
wss.on('connection', (ws, req) => {
  const url = (req.url || '').split('?')[0];
  const handler = wsHandlers[url];
  if (handler) handler(ws, req);
  else ws.close(4004, 'unknown ws path');
});

runMigrations(db);

try { ensureStudyBackfill(); } catch (e) { console.error('[study] backfill', e); }

const onServerError = (err: NodeJS.ErrnoException) => {
  console.error(`[server] ${err.code ?? 'error'} on ${HOST}:${PORT}: ${err.message}. Exiting.`);
  try { killAllEngines(); } catch {  }
  try { db.close(); } catch {  }
  process.exit(1);
};
server.on('error', onServerError);
wss.on('error', onServerError);

server.keepAliveTimeout = 120_000;
server.listen(PORT, HOST, () => {
  console.log(`chesslab server on http://${HOST}:${PORT}`);

  bootFeatures().catch((err) => {
    console.error('[features] fatal in strict mode:', err);
    process.exit(1);
  });
});

startAutoSync();
recoverOrphanedImports();
scheduleBackups();

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${signal} — stopping`);
  void stopFeatures();
  const killed = killAllEngines();
  if (killed) console.log(`[shutdown] killed ${killed} stockfish process(es)`);
  try { wss.close(); } catch {  }
  server.close(() => {
    try { db.pragma('wal_checkpoint(TRUNCATE)'); db.close(); } catch {  }
    process.exit(0);
  });

  setTimeout(() => {
    try { db.close(); } catch {  }
    process.exit(0);
  }, 3000).unref();
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => shutdown(sig));

if (process.send) {
  process.on('message', (m) => { if (m === 'shutdown') shutdown('the app closed'); });
  process.on('disconnect', () => shutdown('the app is gone'));
}
