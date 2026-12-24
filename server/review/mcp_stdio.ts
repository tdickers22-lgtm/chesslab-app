import fs from 'node:fs';
import readline from 'node:readline';

interface ToolSpec { name: string; description: string; inputSchema: Record<string, unknown> }
interface RpcRequest { jsonrpc?: string; id?: number | string | null; method?: string; params?: Record<string, unknown> }

const PORT = Number(process.env.CHESSLAB_REVIEW_PORT || 0);
const TOKEN = process.env.CHESSLAB_REVIEW_TOKEN || readTokenFile(process.env.CHESSLAB_REVIEW_TOKEN_FILE);
const MAX_CALLS = Math.max(1, Number(process.env.CHESSLAB_REVIEW_MAX_CALLS || 12));
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

function readTokenFile(file: string | undefined): string {
  if (!file) return '';
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; }
}

function loadTools(): ToolSpec[] {
  const f = process.env.CHESSLAB_REVIEW_TOOLS;
  if (!f) return [];
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    return Array.isArray(j) ? j.filter((t) => t && typeof t.name === 'string') : [];
  } catch { return []; }
}

const tools = loadTools();
let calls = 0;
const TOOL_ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

function send(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
}
const reply = (id: RpcRequest['id'], result: unknown) => send({ id, result });
const fail = (id: RpcRequest['id'], code: number, message: string) => send({ id, error: { code, message } });
const toolText = (text: string, isError = false) => ({ content: [{ type: 'text', text }], isError });

async function callTool(name: string, args: unknown): Promise<{ content: Array<{ type: string; text: string }>; isError: boolean }> {
  if (!tools.some((t) => t.name === name)) return toolText(`unknown tool ${name}`, true);
  if (calls >= MAX_CALLS) return toolText(`call cap reached (${MAX_CALLS} calls per answer): write the answer now`, true);
  calls++;
  if (!PORT || !TOKEN) return toolText('the ChessLab server is not configured for this turn', true);
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/review/tool/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ input: args ?? {} }),
      signal: AbortSignal.timeout(60_000),
    });
    let body: { ok?: boolean; text?: string; error?: string } = {};
    try { body = await res.json() as typeof body; } catch {  }
    if (res.status === 401) return toolText('this turn has ended: the tool token expired', true);
    if (!res.ok) return toolText(body.error || `the tool server answered ${res.status}`, true);
    return toolText(body.text ?? body.error ?? '', body.ok === false);
  } catch (err) {
    return toolText(`could not reach the ChessLab server: ${(err as Error).message}`, true);
  }
}

async function handle(req: RpcRequest): Promise<void> {
  const { id, method, params } = req;
  const isNotification = id === undefined || id === null;
  switch (method) {
    case 'initialize': {
      const asked = typeof params?.protocolVersion === 'string' ? params.protocolVersion : SUPPORTED[0];
      reply(id, {
        protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'chesslab', version: '1.0.0' },
      });
      return;
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return;
    case 'ping':
      if (!isNotification) reply(id, {});
      return;
    case 'tools/list':

      reply(id, { tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: TOOL_ANNOTATIONS })) });
      return;
    case 'tools/call': {
      const name = typeof params?.name === 'string' ? params.name : '';
      reply(id, await callTool(name, params?.arguments));
      return;
    }
    default:
      if (!isNotification) fail(id, -32601, `method not found: ${method}`);
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let pending = Promise.resolve();
rl.on('line', (line) => {
  const t = line.trim();
  if (!t) return;
  let req: RpcRequest;
  try { req = JSON.parse(t) as RpcRequest; } catch { fail(null, -32700, 'parse error'); return; }

  pending = pending.then(() => handle(req)).catch((err) => fail(req.id ?? null, -32603, (err as Error).message));
});
rl.on('close', () => { pending.finally(() => process.exit(0)); });
