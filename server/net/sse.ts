import type { Request, Response } from 'express';

export const SSE_HEARTBEAT_MS = Math.max(50, Number(process.env.CHESSLAB_SSE_HEARTBEAT_MS) || 15_000);

export interface SSEStream {

  send(event: string, data: unknown): void;

  end(): void;

  readonly closed: boolean;

  onClientClose(cb: () => void): void;
}

export function wantsSSE(req: Request): boolean {
  return /text\/event-stream/.test(String(req.headers.accept ?? '')) || req.query.stream === '1';
}

export function openSSE(res: Response, opts: { heartbeatMs?: number } = {}): SSEStream {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  let closed = false;
  let ended = false;
  const closers: Array<() => void> = [];
  const write = (chunk: string) => {
    if (closed || res.writableEnded || res.destroyed) return;
    try { res.write(chunk); } catch { closed = true; }
  };
  write(': open\n\n');
  const beat = setInterval(() => write(': heartbeat\n\n'), opts.heartbeatMs ?? SSE_HEARTBEAT_MS);
  beat.unref?.();
  res.on('close', () => {
    const byClient = !ended;
    closed = true;
    clearInterval(beat);
    if (byClient) for (const cb of closers.splice(0)) { try { cb(); } catch {  } }
  });
  return {
    send(event, data) { write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); },
    end() {
      if (ended) return;
      ended = true;
      clearInterval(beat);
      if (!res.writableEnded) { try { res.end(); } catch {  } }
      closed = true;
    },
    get closed() { return closed; },
    onClientClose(cb) { if (closed && !ended) cb(); else closers.push(cb); },
  };
}
