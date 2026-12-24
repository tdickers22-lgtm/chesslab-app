export interface SSEEvent { event: string; data: string }

export interface SSEParse { events: SSEEvent[]; rest: string }

export function parseSSE(buffer: string): SSEParse {
  const text = buffer.replace(/\r\n?/g, '\n');
  const events: SSEEvent[] = [];
  let start = 0;
  for (let end = text.indexOf('\n\n', start); end !== -1; end = text.indexOf('\n\n', start)) {
    const block = text.slice(start, end);
    start = end + 2;
    let event = 'message';
    const data: string[] = [];
    let any = false;
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') { event = value; any = true; } else if (field === 'data') { data.push(value); any = true; }
    }
    if (any) events.push({ event, data: data.join('\n') });
  }
  return { events, rest: text.slice(start) };
}

export async function readSSE(res: Response, onEvent: (e: SSEEvent) => void): Promise<void> {
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('text/event-stream') || !res.body) {
    onEvent({ event: 'answer', data: await res.text() });
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += decoder.decode(value, { stream: true });
    if (done) buf += decoder.decode() + '\n\n';
    const parsed = parseSSE(buf);
    buf = parsed.rest;
    for (const e of parsed.events) onEvent(e);
    if (done) return;
  }
}

async function errorEvent(res: Response): Promise<SSEEvent> {
  let message = `${res.status}`;
  try { const j = await res.json(); message = j.error || j.message || message; } catch {  }
  return { event: 'error', data: JSON.stringify({ message }) };
}

export async function postSSE(url: string, body: unknown, opts: { signal?: AbortSignal; onEvent: (e: SSEEvent) => void }): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (!res.ok) { opts.onEvent(await errorEvent(res)); return; }
  await readSSE(res, opts.onEvent);
}

export async function getSSE(url: string, opts: { signal?: AbortSignal; onEvent: (e: SSEEvent) => void }): Promise<void> {
  const res = await fetch(url, { headers: { Accept: 'text/event-stream' }, signal: opts.signal });
  if (!res.ok) { opts.onEvent(await errorEvent(res)); return; }
  await readSSE(res, opts.onEvent);
}
