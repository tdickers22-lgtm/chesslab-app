import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAnswer } from '../schema';
import { openBridge, closeBridge, toolSpecs, MAX_CALLS } from '../tools/index';
import { parseResetAt, plainQuotes } from '../walls';
import { serialTurn } from './queue';
import type { Runner, RunnerError, RunnerResult, RunnerTurn } from '../types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../../..');

export function findProgram(name: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const home = os.homedir(), win = process.platform === 'win32';
  const dirs = [...String(env.PATH ?? '').split(path.delimiter).filter((d) => path.isAbsolute(d)),
    path.join(home, '.local/bin'), path.join(home, '.claude/local'), path.join(home, '.npm-global/bin'),
    ...(win ? [path.join(env.APPDATA ?? home, 'npm')] : ['/opt/homebrew/bin', '/usr/local/bin'])];
  for (const d of dirs) {
    const f = path.join(d, win ? `${name}.exe` : name);
    try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f; } catch {  }
  }
  return null;
}
export const CLAUDE_BIN = process.env.CHESSLAB_CLAUDE_BIN || findProgram('claude') || path.join(os.homedir(), '.local/bin/claude');
export const CLI_TIMEOUT_MS = 120_000;
export const MCP_SCRIPT = path.join(__dirname, '..', 'mcp_stdio.ts');
export const TSX_LOADER = path.join(REPO, 'node_modules', 'tsx', 'dist', 'loader.mjs');

export const QUOTA_RX = /session limit|rate.?limit(?:ed| reached| exceeded)|usage limit|out of (?:extra )?usage|increase (?:your|the) limit|you['’]ve hit your|quota.?exceed|credit.?exhaust|resource.?exhausted|(?:status|http|code|error)\W{0,3}429\b|\(429\)|too many requests|\boverloaded_error\b|insufficient.?quota|monthly limit|weekly limit/i;
export const AUTH_RX = /not logged in|please run \/login|\/login\b|codex login|invalid api key|authentication[_ ](?:error|failed)|unauthori[sz]ed|(?:status|http|code|error)\W{0,3}401\b|\(401\)|oauth token (?:has )?expired|access token could not be refreshed|credentials? (?:not found|expired|missing)|login required|sign in again|log in again/i;

const PLAIN_LINES = 20;

export function keepPlain(list: string[], line: string): void {
  const t = line.trim();
  if (!t) return;
  list.push(t.slice(0, 500));
  if (list.length > PLAIN_LINES) list.splice(0, list.length - PLAIN_LINES);
}

export const statusText = (status: unknown): string | null => (typeof status === 'number' || (typeof status === 'string' && status) ? `api_error_status ${status}` : null);

const streamText = (s: unknown): string => plainQuotes(typeof s === 'string' ? s : s == null ? '' : JSON.stringify(s));

export function matchedEvidence(rx: RegExp, ...streams: unknown[]): string {
  for (const s of streams) {
    const t = streamText(s);
    const m = rx.exec(t);
    if (m) return t.slice(Math.max(0, m.index - 40), m.index + 240).replace(/\s+/g, ' ').trim();
  }
  return '';
}

function matchedStream(rx: RegExp, streams: unknown[]): string {
  for (const s of streams) {
    const t = streamText(s);
    if (rx.test(t)) return t.slice(0, 4000);
  }
  return '';
}

export interface FailureWords { quota: string; auth: string }
export const CLAUDE_WORDS: FailureWords = { quota: 'Claude usage limit reached', auth: 'The claude CLI is not signed in' };

export function classifyText(words: FailureWords, message: string, ...streams: unknown[]): RunnerError {
  const q = matchedEvidence(QUOTA_RX, ...streams);
  if (q) return { kind: 'quota', message: words.quota, evidence: q, resetAt: parseResetAt(matchedStream(QUOTA_RX, streams)) };
  const a = matchedEvidence(AUTH_RX, ...streams);
  if (a) return { kind: 'auth', message: words.auth, evidence: a };
  return { kind: 'error', message };
}

export function classifyFailure(message: string, ...streams: unknown[]): RunnerError {
  return classifyText(CLAUDE_WORDS, message, ...streams);
}

export function childEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_') || k === 'NODE_OPTIONS' || k === 'NODE_TEST_CONTEXT') continue;
    env[k] = v;
  }
  env.GROKBRIDGE_HOOKS = '0';
  return env;
}

export interface CliOptions {
  bin?: string;

  port: () => number;
  dataDir: string;
  timeoutMs?: number;

  extraArgs?: string[];
  env?: NodeJS.ProcessEnv;

  baseEnv?: NodeJS.ProcessEnv;

  node?: string;

  settingSources?: string | null;

  onSummary?: (s: StreamSummary, stderr: string) => void;
}

export function writeTurnFiles(dataDir: string, token: string, port: number, allow: string[], node: string): { dir: string; mcp: string; sandbox: string } {
  const sandbox = path.join(dataDir, 'review-sandbox');
  fs.mkdirSync(sandbox, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chesslab-turn-'));
  const tools = path.join(dir, 'tools.json');
  fs.writeFileSync(tools, JSON.stringify(toolSpecs(allow)));
  const mcp = path.join(dir, 'mcp.json');
  fs.writeFileSync(mcp, JSON.stringify({
    mcpServers: {
      chesslab: {
        type: 'stdio', command: node, args: ['--import', TSX_LOADER, MCP_SCRIPT],
        env: { CHESSLAB_REVIEW_PORT: String(port), CHESSLAB_REVIEW_TOKEN: token, CHESSLAB_REVIEW_TOOLS: tools, CHESSLAB_REVIEW_MAX_CALLS: String(MAX_CALLS) },
      },
    },
  }));
  fs.chmodSync(mcp, 0o600);
  return { dir, mcp, sandbox };
}

export const DEFAULT_SETTING_SOURCES = '';

export function cliArgs(turn: Pick<RunnerTurn, 'prompt' | 'system' | 'schema' | 'model' | 'effort'>, mcp: string, extra: string[] = [], settingSources: string | null = DEFAULT_SETTING_SOURCES): string[] {
  return [
    '-p', turn.prompt,
    '--model', turn.model,
    '--effort', turn.effort,
    '--output-format', 'stream-json', '--verbose',
    '--json-schema', JSON.stringify(turn.schema),
    '--strict-mcp-config', '--mcp-config', mcp,
    '--tools', '',
    '--allowedTools', 'mcp__chesslab__*',
    '--system-prompt', turn.system,
    '--no-session-persistence',
    ...(settingSources === null ? [] : ['--setting-sources', settingSources]),
    ...extra,
  ];
}

export interface StreamSummary {
  result: Record<string, unknown> | null;
  toolUses: Array<{ name: string; input: unknown }>;
  initTools: string[] | null;
  mcpStatus: string | null;
  lines: number;

  apiErrors: string[];

  plain: string[];
}

export const emptyStreamSummary = (): StreamSummary => ({ result: null, toolUses: [], initTools: null, mcpStatus: null, lines: 0, apiErrors: [], plain: [] });

export function readStreamLine(line: string, s: StreamSummary, onTool?: (name: string) => void): void {
  const t = line.trim();
  if (!t) return;
  let ev: Record<string, unknown>;
  try { ev = JSON.parse(t) as Record<string, unknown>; } catch { keepPlain(s.plain, t); return; }
  if (!ev || typeof ev !== 'object') return;
  s.lines++;
  if (ev.type === 'system' && ev.subtype === 'init') {
    s.initTools = Array.isArray(ev.tools) ? (ev.tools as string[]) : null;
    const servers = Array.isArray(ev.mcp_servers) ? ev.mcp_servers as Array<{ name: string; status: string }> : [];
    s.mcpStatus = servers.find((x) => x.name === 'chesslab')?.status ?? null;
  } else if (ev.type === 'assistant') {
    const message = (ev.message ?? {}) as { content?: unknown[]; model?: unknown };
    const content = (Array.isArray(message.content) ? message.content : []) as Array<{ type?: string; name?: string; input?: unknown; text?: unknown }>;

    if (ev.isApiErrorMessage === true || (typeof ev.error === 'string' && ev.error) || message.model === '<synthetic>') {
      const text = content.filter((c) => c.type === 'text' && typeof c.text === 'string').map((c) => c.text as string).join(' ');
      const said = [typeof ev.error === 'string' ? ev.error : '', text].filter(Boolean).join(': ');
      if (said) s.apiErrors.push(said.slice(0, 1000));
    }
    for (const c of content) {
      if (c.type === 'tool_use' && typeof c.name === 'string') {
        s.toolUses.push({ name: c.name, input: c.input });
        if (c.name.startsWith('mcp__chesslab__')) onTool?.(c.name.slice('mcp__chesslab__'.length));
      }
    }
  } else if (ev.type === 'result') {
    s.result = ev;
  }
}

let running: ChildProcess | null = null;

export function cliBusy(): boolean { return running !== null; }

export function createCliRunner(opts: CliOptions): Runner {
  const bin = opts.bin ?? CLAUDE_BIN;
  const timeoutMs = opts.timeoutMs ?? CLI_TIMEOUT_MS;
  const runner: Runner = {
    name: 'cli',
    model: 'claude-opus-5-5',
    run(turn: RunnerTurn): Promise<RunnerResult> {
      return serialTurn(() => runOnce(turn));
    },
  };

  async function runOnce(turn: RunnerTurn): Promise<RunnerResult> {
    const t0 = Date.now();
    const done = (r: Partial<RunnerResult>): RunnerResult => ({ answer: null, raw: null, error: null, model: turn.model, ms: Date.now() - t0, ...r });
    if (turn.signal?.aborted) return done({ error: { kind: 'aborted', message: 'the request was cancelled' } });
    if (!fs.existsSync(bin)) return done({ error: { kind: 'unavailable', message: `the claude CLI is not at ${bin}` } });
    const token = openBridge(turn.session, { maxCalls: MAX_CALLS, ttlMs: timeoutMs + 30_000 });
    let files: { dir: string; mcp: string; sandbox: string } | null = null;
    try {
      files = writeTurnFiles(opts.dataDir, token, opts.port(), turn.session.allowed(), opts.node ?? process.execPath);
      const args = cliArgs(turn, files.mcp, opts.extraArgs, opts.settingSources === undefined ? DEFAULT_SETTING_SOURCES : opts.settingSources);
      turn.onEvent?.({ type: 'status', message: 'thinking' });
      const summary = emptyStreamSummary();
      let stderr = '';
      const outcome = await new Promise<'exit' | 'timeout' | 'aborted' | 'spawn'>((resolve) => {
        let child: ChildProcess;
        try {
          child = spawn(bin, args, { cwd: files!.sandbox, stdio: ['ignore', 'pipe', 'pipe'], env: { ...childEnv(opts.baseEnv ?? process.env), ...(opts.env ?? {}) } });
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
          try { child.kill('SIGTERM'); } catch {  }
          setTimeout(() => { try { if (child.exitCode === null) child.kill('SIGKILL'); } catch {  } }, 2000).unref?.();
        };
        const timer = setTimeout(() => { kill(); finish('timeout'); }, timeoutMs);
        const onAbort = () => { kill(); finish('aborted'); };
        turn.signal?.addEventListener('abort', onAbort, { once: true });
        child.stdout?.on('data', (d: Buffer) => {
          buf += d.toString();
          let i: number;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            readStreamLine(line, summary, (name) => turn.onEvent?.({ type: 'tool', tool: name }));
          }
        });
        child.stderr?.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-8000); });
        child.on('error', (err) => { stderr += `\n${err.message}`; finish('spawn'); });
        child.on('close', () => {
          if (buf.trim()) readStreamLine(buf, summary);
          running = null;
          finish('exit');
        });
      });
      running = null;
      try { opts.onSummary?.(summary, stderr); } catch {  }
      if (outcome === 'timeout') return done({ error: { kind: 'timeout', message: `no answer within ${Math.round(timeoutMs / 1000)} s` } });
      if (outcome === 'aborted') return done({ error: { kind: 'aborted', message: 'the request was cancelled' } });
      if (outcome === 'spawn') return done({ error: { kind: 'unavailable', message: `could not start the claude CLI: ${stderr.slice(0, 200)}` } });
      const r = summary.result;
      const usage = r?.usage as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } | undefined;
      const usageOut = usage ? {
        inputTokens: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
        outputTokens: usage.output_tokens ?? 0,
        costUsd: typeof r?.total_cost_usd === 'number' ? r.total_cost_usd as number : undefined,
      } : null;
      if (!r || r.is_error === true || (typeof r.subtype === 'string' && r.subtype !== 'success')) {
        const msg = typeof r?.result === 'string' && r.result ? r.result : `the claude CLI ended without an answer${r?.subtype ? ` (${r.subtype})` : ''}`;

        const error = classifyFailure(msg.slice(0, 300), r?.result, r?.errors, statusText(r?.api_error_status), ...summary.apiErrors, stderr, ...summary.plain);
        return done({ raw: r?.result ?? null, usage: usageOut, error });
      }
      const raw = r.structured_output ?? r.result ?? null;
      const answer = parseAnswer(r.structured_output ?? null) ?? parseAnswer(typeof r.result === 'string' ? r.result : null);
      return done({ answer, raw, usage: usageOut, error: answer ? null : { kind: 'error', message: 'the answer did not match the schema' } });
    } finally {
      closeBridge(token);
      if (files) { try { fs.rmSync(files.dir, { recursive: true, force: true }); } catch {  } }
    }
  }

  return runner;
}

export async function probeCliAuth(opts: { bin?: string; dataDir: string; env?: NodeJS.ProcessEnv; timeoutMs?: number }): Promise<{ authed: boolean; reason: string; ms: number; error?: RunnerError | null }> {
  const bin = opts.bin ?? CLAUDE_BIN;
  const t0 = Date.now();
  if (!fs.existsSync(bin)) return { authed: false, reason: `the claude CLI is not at ${bin}`, ms: 0 };
  const sandbox = path.join(opts.dataDir, 'review-sandbox');
  fs.mkdirSync(sandbox, { recursive: true });
  return new Promise((resolve) => {
    const child = spawn(bin, [
      '-p', 'Reply with the single word ok.', '--model', 'claude-opus-5-5', '--effort', 'low',
      '--output-format', 'json', '--strict-mcp-config', '--tools', '', '--no-session-persistence',
      '--system-prompt', 'You answer with one word.',
    ], { cwd: sandbox, stdio: ['ignore', 'pipe', 'pipe'], env: opts.env ?? childEnv() });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {  } }, opts.timeoutMs ?? 60_000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ authed: false, reason: e.message, ms: Date.now() - t0 }); });
    child.on('close', () => {
      clearTimeout(timer);
      let j: Record<string, unknown> | null = null;
      try { j = JSON.parse(out.trim().split('\n').pop() || '') as Record<string, unknown>; } catch {  }
      if (j && j.is_error === false && typeof j.result === 'string') resolve({ authed: true, reason: 'ok', ms: Date.now() - t0 });
      else {

        const e = classifyFailure(String(j?.result ?? (err || out)).slice(0, 200), j?.result, j?.errors, statusText(j?.api_error_status), err, j ? null : out);
        resolve({ authed: false, reason: e.evidence || e.message, ms: Date.now() - t0, error: e });
      }
    });
  });
}
