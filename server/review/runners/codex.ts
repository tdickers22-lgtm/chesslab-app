import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseAnswer } from '../schema';
import { openBridge, closeBridge, toolSpecs, MAX_CALLS } from '../tools/index';
import { childEnv, classifyText, keepPlain, MCP_SCRIPT, TSX_LOADER, type FailureWords } from './cli';
import { serialTurn } from './queue';
import { modelLabel } from '../labels';
import type { Runner, RunnerError, RunnerResult, RunnerTurn } from '../types';

export const CODEX_MODEL = (process.env.CHESSLAB_CODEX_MODEL || '').trim() || 'gpt-6.2-astra';
export const CODEX_TIMEOUT_MS = 120_000;
export { modelLabel };

export function resolveCodexBin(env: NodeJS.ProcessEnv = process.env): string | null {
  const forced = (env.CHESSLAB_CODEX_BIN ?? '').trim();
  if (forced) return path.resolve(forced);
  for (const dir of String(env.PATH ?? '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const f = path.join(dir, 'codex');
    try {
      fs.accessSync(f, fs.constants.X_OK);
      if (fs.statSync(f).isFile()) return f;
    } catch {  }
  }
  return null;
}

export const CODEX_BIN = resolveCodexBin();

export function codexInstalled(bin: string | null = CODEX_BIN): boolean {
  if (!bin) return false;
  try { return fs.statSync(bin).isFile(); } catch { return false; }
}

export const CODEX_WORDS: FailureWords = {
  quota: `${modelLabel(CODEX_MODEL)} usage limit reached`,
  auth: 'Codex is not signed in',
};

export const CODEX_FEATURES_OFF = [
  'shell_tool', 'unified_exec', 'apps', 'plugins', 'hooks', 'memories',
  'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser',
  'image_generation', 'view_image', 'multi_agent', 'multi_agent_v2', 'goals', 'tool_suggest',
] as const;

export const CODEX_SYSTEM_NOTE = 'You answer this one question yourself, in this one turn. Your only working tools are the chesslab ones (mcp__chesslab): call them directly or from exec. Do not spawn agents, do not edit or read files, and do not ask the user anything. Your final message is the answer object and nothing else.';

export function tomlValue(v: string | number | boolean | string[] | Record<string, string>): string {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return `[${v.map((x) => JSON.stringify(x)).join(', ')}]`;
  const parts = Object.entries(v).map(([k, x]) => {
    if (!/^[A-Za-z0-9_-]+$/.test(k)) throw new Error(`not a bare TOML key: ${k}`);
    return `${k} = ${JSON.stringify(x)}`;
  });
  return `{ ${parts.join(', ')} }`;
}

export interface CodexTurnFiles {

  dir: string;
  sandbox: string;
  schema: string;
  system: string;
  token: string;
  tools: string;
}

export function writeCodexTurnFiles(dataDir: string, token: string, allow: string[], system: string, schema: Record<string, unknown>): CodexTurnFiles {
  const sandbox = path.join(dataDir, 'review-sandbox');
  fs.mkdirSync(sandbox, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chesslab-codex-'));
  const f = (name: string) => path.join(dir, name);
  fs.writeFileSync(f('tools.json'), JSON.stringify(toolSpecs(allow)));
  fs.writeFileSync(f('schema.json'), JSON.stringify(schema));
  fs.writeFileSync(f('system.md'), `${system.trim()}\n\n${CODEX_SYSTEM_NOTE}\n`);
  fs.writeFileSync(f('token'), token, { mode: 0o600 });
  fs.chmodSync(f('token'), 0o600);
  return { dir, sandbox, schema: f('schema.json'), system: f('system.md'), token: f('token'), tools: f('tools.json') };
}

export interface CodexArgsOptions {
  port: number;

  node: string;
  model: string;

  extra?: string[];
}

export function codexArgs(turn: Pick<RunnerTurn, 'prompt' | 'effort'>, files: CodexTurnFiles, o: CodexArgsOptions): string[] {
  const c = (key: string, v: Parameters<typeof tomlValue>[0]) => ['-c', `${key}=${tomlValue(v)}`];
  return [
    'exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config',
    '-s', 'read-only', '-C', files.sandbox,
    '-m', o.model,
    '--output-schema', files.schema,
    ...c('model_reasoning_effort', turn.effort),
    ...c('approval_policy', 'never'),
    ...c('web_search', 'disabled'),
    ...c('notify', []),
    ...c('check_for_update_on_startup', false),
    ...c('model_instructions_file', files.system),
    ...c('skills.include_instructions', false),
    ...c('include_permissions_instructions', false),
    ...c('include_apps_instructions', false),
    ...c('include_environment_context', false),
    ...c('include_collaboration_mode_instructions', false),
    ...c('agents.max_threads', 1),
    ...CODEX_FEATURES_OFF.flatMap((f) => c(`features.${f}`, false)),
    ...c('mcp_servers.chesslab.command', o.node),
    ...c('mcp_servers.chesslab.args', ['--import', TSX_LOADER, MCP_SCRIPT]),
    ...c('mcp_servers.chesslab.env', {
      CHESSLAB_REVIEW_PORT: String(o.port),
      CHESSLAB_REVIEW_TOKEN_FILE: files.token,
      CHESSLAB_REVIEW_TOOLS: files.tools,
      CHESSLAB_REVIEW_MAX_CALLS: String(MAX_CALLS),
    }),
    ...c('mcp_servers.chesslab.required', true),
    ...c('mcp_servers.chesslab.startup_timeout_sec', 20),
    ...c('mcp_servers.chesslab.tool_timeout_sec', 60),
    ...c('mcp_servers.chesslab.default_tools_approval_mode', 'approve'),
    ...(o.extra ?? []),

    '--', turn.prompt,
  ];
}

export interface CodexSummary {
  threadId: string | null;

  messages: string[];
  toolCalls: Array<{ server: string; tool: string; status: string; error: string | null }>;

  errors: string[];

  warnings: string[];

  plain: string[];
  usage: { input_tokens?: number; cached_input_tokens?: number; output_tokens?: number; reasoning_output_tokens?: number } | null;
  completed: boolean;
  failed: boolean;
  itemTypes: Record<string, number>;
  lines: number;
}

export const emptySummary = (): CodexSummary => ({
  threadId: null, messages: [], toolCalls: [], errors: [], warnings: [], plain: [], usage: null, completed: false, failed: false, itemTypes: {}, lines: 0,
});

const str = (x: unknown): string => (typeof x === 'string' ? x : x == null ? '' : JSON.stringify(x));

export function readCodexLine(line: string, s: CodexSummary): void {
  const t = line.trim();
  if (!t) return;
  let ev: Record<string, unknown>;
  try { ev = JSON.parse(t) as Record<string, unknown>; } catch { keepPlain(s.plain, t); return; }
  if (!ev || typeof ev !== 'object') return;
  s.lines++;
  switch (ev.type) {
    case 'thread.started':
      s.threadId = typeof ev.thread_id === 'string' ? ev.thread_id : null;
      return;
    case 'item.started':
    case 'item.updated':
    case 'item.completed': {
      const item = (ev.item ?? {}) as Record<string, unknown>;
      const kind = typeof item.type === 'string' ? item.type : 'unknown';
      if (ev.type !== 'item.completed') return;
      s.itemTypes[kind] = (s.itemTypes[kind] ?? 0) + 1;
      if (kind === 'agent_message' && typeof item.text === 'string') s.messages.push(item.text);
      else if (kind === 'error') s.warnings.push(str(item.message).slice(0, 500));
      else if (kind === 'mcp_tool_call') {
        const err = item.error as { message?: unknown } | null | undefined;
        s.toolCalls.push({ server: str(item.server), tool: str(item.tool), status: str(item.status), error: err ? str(err.message ?? err) : null });
      }
      return;
    }
    case 'turn.completed':
      s.completed = true;
      s.usage = (ev.usage && typeof ev.usage === 'object' ? ev.usage : null) as CodexSummary['usage'];
      return;
    case 'turn.failed': {
      s.failed = true;
      const m = str((ev.error as { message?: unknown } | undefined)?.message ?? ev.error);
      if (m && !s.errors.includes(m)) s.errors.push(m);
      return;
    }
    case 'error': {
      const m = str(ev.message);
      if (m && !s.errors.includes(m)) s.errors.push(m);
      return;
    }
    default:
  }
}

export interface CodexOptions {

  bin?: string | null;

  port: () => number;
  dataDir: string;
  model?: string;
  timeoutMs?: number;

  extraArgs?: string[];

  env?: NodeJS.ProcessEnv;

  node?: string;

  onSummary?: (s: CodexSummary, stderr: string, args: string[]) => void;
}

let running: ChildProcess | null = null;

export function codexBusy(): boolean { return running !== null; }

function signalGroup(child: ChildProcess, sig: NodeJS.Signals): void {
  if (!child.pid) return;
  try { process.kill(-child.pid, sig); } catch {
    try { child.kill(sig); } catch {  }
  }
}

process.once('exit', () => { if (running) signalGroup(running, 'SIGKILL'); });

export function createCodexRunner(opts: CodexOptions): Runner {
  const model = opts.model ?? CODEX_MODEL;
  const timeoutMs = opts.timeoutMs ?? CODEX_TIMEOUT_MS;
  return {
    name: 'codex',
    model,
    run(turn: RunnerTurn): Promise<RunnerResult> {
      return serialTurn(() => runOnce(turn));
    },
  };

  async function runOnce(turn: RunnerTurn): Promise<RunnerResult> {
    const t0 = Date.now();
    const done = (r: Partial<RunnerResult>): RunnerResult => ({ answer: null, raw: null, error: null, model, ms: Date.now() - t0, ...r });
    if (turn.signal?.aborted) return done({ error: { kind: 'aborted', message: 'the request was cancelled' } });
    const bin = opts.bin === undefined ? CODEX_BIN : opts.bin;
    if (!bin || !codexInstalled(bin)) return done({ error: { kind: 'unavailable', message: bin ? `codex is not at ${bin}` : 'codex is not installed' } });
    const token = openBridge(turn.session, { maxCalls: MAX_CALLS, ttlMs: timeoutMs + 30_000 });
    let files: CodexTurnFiles | null = null;
    const session = turn.session;
    const prevOnCall = session.onCall;
    session.onCall = (e) => {
      turn.onEvent?.(e.phase === 'start' ? { type: 'tool', tool: e.tool } : { type: 'tool', tool: e.tool, id: e.id, ok: e.ok, ms: e.ms });
    };
    try {
      files = writeCodexTurnFiles(opts.dataDir, token, session.allowed(), turn.system, turn.schema);
      const args = codexArgs(turn, files, { port: opts.port(), node: opts.node ?? process.execPath, model, extra: opts.extraArgs });
      turn.onEvent?.({ type: 'status', message: 'thinking' });
      const summary = emptySummary();
      let stderr = '';
      let exitCode: number | null = null;
      const outcome = await new Promise<'exit' | 'timeout' | 'aborted' | 'spawn'>((resolve) => {
        let child: ChildProcess;
        try {
          child = spawn(bin, args, {
            cwd: files!.sandbox, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
            env: { ...childEnv(process.env), ...(opts.env ?? {}) },
          });
        } catch (err) {
          stderr = (err as Error).message;
          resolve('spawn');
          return;
        }
        running = child;
        let buf = '';
        let settled = false;
        const finish = (how: 'exit' | 'timeout' | 'aborted' | 'spawn') => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          turn.signal?.removeEventListener('abort', onAbort);
          resolve(how);
        };
        const kill = () => {
          signalGroup(child, 'SIGTERM');
          setTimeout(() => signalGroup(child, 'SIGKILL'), 2000).unref?.();
        };
        const timer = setTimeout(() => { kill(); finish('timeout'); }, timeoutMs);
        const onAbort = () => { kill(); finish('aborted'); };
        turn.signal?.addEventListener('abort', onAbort, { once: true });
        child.stdout?.on('data', (d: Buffer) => {
          buf += d.toString();
          let i: number;
          while ((i = buf.indexOf('\n')) >= 0) {
            readCodexLine(buf.slice(0, i), summary);
            buf = buf.slice(i + 1);
          }
        });
        child.stderr?.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-8000); });
        child.on('error', (err) => { stderr += `\n${err.message}`; if (running === child) running = null; finish('spawn'); });
        child.on('close', (code) => {
          if (buf.trim()) readCodexLine(buf, summary);
          exitCode = code;
          if (running === child) running = null;
          finish('exit');
        });
      });
      try { opts.onSummary?.(summary, stderr, args); } catch {  }
      if (outcome === 'timeout') return done({ error: { kind: 'timeout', message: `no answer within ${Math.round(timeoutMs / 1000)} s` } });
      if (outcome === 'aborted') return done({ error: { kind: 'aborted', message: 'the request was cancelled' } });
      if (outcome === 'spawn') return done({ error: { kind: 'unavailable', message: `could not start codex: ${stderr.trim().slice(0, 200)}` } });
      const u = summary.usage;
      const usage = u ? { inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0 } : null;
      const text = summary.messages.length ? summary.messages[summary.messages.length - 1] : null;

      if (summary.failed || !summary.completed) {
        const msg = summary.errors[0] || `codex ended without an answer (exit ${exitCode ?? 'unknown'})`;

        const error: RunnerError = classifyText(CODEX_WORDS, msg.slice(0, 300), ...summary.errors, stderr, ...summary.plain);
        return done({ raw: text, usage, error });
      }
      const answer = parseAnswer(text ?? '');
      return done({ answer, raw: text, usage, error: answer ? null : { kind: 'error', message: text ? 'the answer did not match the schema' : 'codex gave no final message' } });
    } finally {
      session.onCall = prevOnCall;
      closeBridge(token);
      if (files) { try { fs.rmSync(files.dir, { recursive: true, force: true }); } catch {  } }
    }
  }
}
