import Anthropic from '@anthropic-ai/sdk';
import { parseAnswer } from '../schema';
import { toolSpecs } from '../tools/index';
import type { Runner, RunnerError, RunnerResult, RunnerTurn } from '../types';

export const API_MODEL = 'claude-opus-5-5';
export const API_MAX_ITERATIONS = 16;
export const API_TIMEOUT_MS = 120_000;
const UNSUPPORTED = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems', 'uniqueItems', 'pattern']);

export function strictSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(strictSchema);
  if (!s || typeof s !== 'object') return s;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
    if (UNSUPPORTED.has(k)) continue;
    if (k === 'type' && Array.isArray(v)) { out.anyOf = v.map((t) => ({ type: t })); continue; }
    out[k] = k === 'properties' && v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([pk, pv]) => [pk, strictSchema(pv)]))
      : strictSchema(v);
  }
  if (out.type === 'object' && out.additionalProperties === undefined) out.additionalProperties = false;
  return out;
}

function classify(err: unknown): RunnerError {
  if (err instanceof Anthropic.APIUserAbortError) return { kind: 'aborted', message: 'the request was cancelled' };
  if (err instanceof Anthropic.AuthenticationError) return { kind: 'auth', message: 'The Anthropic credentials were rejected', evidence: String((err as Error).message).slice(0, 200) };
  if (err instanceof Anthropic.PermissionDeniedError) return { kind: 'auth', message: 'The Anthropic credentials may not use this model', evidence: String((err as Error).message).slice(0, 200) };
  if (err instanceof Anthropic.RateLimitError) return { kind: 'quota', message: 'Anthropic API rate or usage limit', evidence: String((err as Error).message).slice(0, 200) };
  if (err instanceof Anthropic.APIConnectionTimeoutError) return { kind: 'timeout', message: 'the Anthropic API did not answer in time' };
  if (err instanceof Anthropic.APIConnectionError) return { kind: 'unavailable', message: 'cannot reach api.anthropic.com' };
  if (err instanceof Anthropic.APIError) return { kind: 'error', message: `Anthropic API error ${err.status ?? ''}: ${String(err.message).slice(0, 200)}` };
  return { kind: 'error', message: (err as Error)?.message ?? String(err) };
}

export function createApiRunner(opts: { client?: Anthropic } = {}): Runner {
  return {
    name: 'api',
    model: API_MODEL,
    async run(turn: RunnerTurn): Promise<RunnerResult> {
      const t0 = Date.now();
      const done = (r: Partial<RunnerResult>): RunnerResult => ({ answer: null, raw: null, error: null, model: turn.model, ms: Date.now() - t0, ...r });
      let client: Anthropic;
      try {
        client = opts.client ?? new Anthropic({ timeout: API_TIMEOUT_MS, maxRetries: 1 });
      } catch (err) {
        return done({ error: { kind: 'auth', message: 'no Anthropic API credentials', evidence: (err as Error).message } });
      }
      const specs = toolSpecs(turn.session.allowed());
      const tools = specs.map((t, i) => ({
        name: t.name,
        description: t.description,
        input_schema: strictSchema(t.inputSchema),
        strict: true,
        ...(i === specs.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
      }));
      const system = [{ type: 'text', text: turn.system, cache_control: { type: 'ephemeral' } }];
      const messages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [{ role: 'user', content: turn.prompt }];
      const usage = { inputTokens: 0, outputTokens: 0 };
      try {
        for (let i = 0; i < API_MAX_ITERATIONS; i++) {
          turn.onEvent?.({ type: 'status', message: i === 0 ? 'thinking' : 'reading tool results' });
          const params = {
            model: turn.model || API_MODEL,
            max_tokens: 16000,
            system,
            tools,
            tool_choice: { type: 'auto' },
            messages,
            output_config: { effort: turn.effort, format: { type: 'json_schema', schema: strictSchema(turn.schema) } },
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
          };

          const stream = client.beta.messages.stream(params as never, { signal: turn.signal });
          const msg = await stream.finalMessage() as unknown as {
            stop_reason: string | null; content: Array<{ type: string; text?: string; id?: string; name?: string; input?: unknown }>;
            stop_details?: { category?: string | null } | null; usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
            model?: string;
          };
          const u = msg.usage ?? {};
          usage.inputTokens += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
          usage.outputTokens += u.output_tokens ?? 0;

          if (msg.stop_reason === 'refusal') {
            return done({ usage, error: { kind: 'error', message: `Claude declined this request${msg.stop_details?.category ? ` (${msg.stop_details.category})` : ''}` } });
          }
          if (msg.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: msg.content }); continue; }
          const toolUses = msg.content.filter((b) => b.type === 'tool_use');
          if (!toolUses.length) {
            const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
            const answer = parseAnswer(text);
            return done({ answer, raw: text, usage, model: msg.model ?? turn.model, error: answer ? null : { kind: 'error', message: msg.stop_reason === 'max_tokens' ? 'the answer was cut off' : 'the answer did not match the schema' } });
          }
          if (msg.stop_reason === 'max_tokens') return done({ usage, error: { kind: 'error', message: 'a tool call was cut off' } });
          messages.push({ role: 'assistant', content: msg.content });
          const results = [];
          for (const b of toolUses) {
            turn.onEvent?.({ type: 'tool', tool: b.name });
            const out = await turn.session.call(String(b.name), b.input);
            turn.onEvent?.({ type: 'tool', tool: b.name, id: out.result.id, ok: out.result.ok, ms: out.result.ms });
            results.push({ type: 'tool_result', tool_use_id: b.id, content: out.text, ...(out.result.ok ? {} : { is_error: true }) });
          }

          messages.push({ role: 'user', content: results });
        }
        return done({ usage, error: { kind: 'error', message: 'too many tool rounds without an answer' } });
      } catch (err) {
        return done({ usage, error: classify(err) });
      }
    },
  };
}
