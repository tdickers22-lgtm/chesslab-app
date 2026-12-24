import Anthropic from '@anthropic-ai/sdk';
import { parseAnswer } from '../schema';
import { toolSpecs } from '../tools/index';
import { aiAccount, authHeaders, type AiAccount } from '../account';
import { aiProvider } from '../../../shared/aiProviders';
import { createApiRunner, API_TIMEOUT_MS } from './api';
import { createOllamaRunner } from './ollama';
import type { Runner, RunnerError, RunnerResult, RunnerTurn } from '../types';

export const KEY_MAX_ROUNDS = 16;
interface Message { role: string; content: string | null; tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>; tool_call_id?: string; [k: string]: unknown }

export function keyError(status: number, body: string, label: string, retryAfter: string | null = null): RunnerError {
  const evidence = body.replace(/(sk|key|gsk|xai|AIza)[-\w]{12,}/g, '[key]').slice(0, 200);
  if (status === 401 || status === 403) return { kind: 'auth', message: `${label} does not accept the key`, evidence };
  if (status === 402 || /insufficient[_ ](quota|balance|credit)|billing/i.test(body)) return { kind: 'quota', message: `${label}: no credit left`, evidence, resetAt: null };
  if (status === 429) { const s = Number(retryAfter); return { kind: 'quota', message: `${label}: limit reached`, evidence, resetAt: Number.isFinite(s) && s > 0 ? Date.now() + s * 1000 : null }; }
  if (status === 404) return { kind: 'unavailable', message: `${label} does not have this model`, evidence };
  return { kind: 'error', message: `${label} answered ${status}`, evidence };
}

async function runChat(a: AiAccount, turn: RunnerTurn): Promise<RunnerResult> {
  const t0 = Date.now(), label = aiProvider(a.provider)?.label ?? 'The service';
  const usage = { inputTokens: 0, outputTokens: 0 };
  const done = (r: Partial<RunnerResult>): RunnerResult => ({ answer: null, raw: null, error: null, model: a.model, ms: Date.now() - t0, usage, ...r });
  const tools = toolSpecs(turn.session.allowed()).map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
  const messages: Message[] = [
    { role: 'system', content: `${turn.system}\n\nWhen you are done with the tools, reply with one JSON object and nothing else. It has this schema:\n${JSON.stringify(turn.schema)}` },
    { role: 'user', content: turn.prompt },
  ];

  const extra: Record<string, unknown> = a.provider === 'openai' ? { reasoning_effort: turn.effort === 'max' ? 'xhigh' : turn.effort } : a.provider === 'openrouter' ? { max_tokens: 8000 } : {};
  const stop = AbortSignal.timeout(API_TIMEOUT_MS);
  const signal = turn.signal ? AbortSignal.any([turn.signal, stop]) : stop;
  let asked = false;
  try {
    for (let i = 0; i < KEY_MAX_ROUNDS; i++) {
      turn.onEvent?.({ type: 'status', message: i === 0 ? 'thinking' : 'reading tool results' });
      const send = () => fetch(`${a.base}/chat/completions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders(a) }, signal, redirect: 'error',
        body: JSON.stringify({ model: a.model, messages, ...(tools.length && !asked ? { tools, tool_choice: 'auto' } : {}), ...extra }),
      });
      let res = await send();
      let text = await res.text();
      if (res.status === 400 && Object.keys(extra).length) { for (const k of Object.keys(extra)) delete extra[k]; res = await send(); text = await res.text(); }
      if (!res.ok) return done({ error: keyError(res.status, text, label, res.headers.get('retry-after')) });
      let j: any = null;
      try { j = JSON.parse(text); } catch {  }
      usage.inputTokens += Number(j?.usage?.prompt_tokens) || 0;
      usage.outputTokens += Number(j?.usage?.completion_tokens) || 0;
      const m = j?.choices?.[0]?.message as Message | undefined;
      if (!m) return done({ error: { kind: 'error', message: `${label} sent no answer`, evidence: text.slice(0, 200) } });
      const calls = asked ? [] : (m.tool_calls ?? []).filter((c) => c?.function?.name);
      if (calls.length) {
        messages.push({ ...m, content: m.content ?? null });
        for (const c of calls) {
          turn.onEvent?.({ type: 'tool', tool: c.function.name });
          let input: unknown = {};
          try { input = JSON.parse(c.function.arguments || '{}'); } catch {  }
          const out = await turn.session.call(c.function.name, input);
          turn.onEvent?.({ type: 'tool', tool: c.function.name, id: out.result.id, ok: out.result.ok, ms: out.result.ms });
          messages.push({ role: 'tool', tool_call_id: c.id, content: out.text });
        }
        continue;
      }
      const raw = typeof m.content === 'string' ? m.content : '';
      const answer = parseAnswer(raw);
      if (answer) return done({ answer, raw });
      if (asked) return done({ raw, error: { kind: 'error', message: 'the answer did not match the schema' } });

      asked = true;
      messages.push({ role: 'assistant', content: raw || '(empty)' }, { role: 'user', content: 'Reply again with only the JSON object of the schema, with the same content.' });
    }
    return done({ error: { kind: 'error', message: 'too many tool rounds without an answer' } });
  } catch (err) {
    if (turn.signal?.aborted) return done({ error: { kind: 'aborted', message: 'the request was cancelled' } });
    if (stop.aborted) return done({ error: { kind: 'timeout', message: `${label} did not answer in time` } });
    return done({ error: { kind: 'unavailable', message: `${label} does not answer`, evidence: String((err as Error).message).slice(0, 200) } });
  }
}

export function createKeyRunner(account: () => AiAccount | null = aiAccount): Runner {
  return {
    name: 'key',
    get model() { return account()?.model ?? ''; },
    async run(turn: RunnerTurn): Promise<RunnerResult> {
      const a = account();
      if (!a) return { answer: null, raw: null, error: { kind: 'unavailable', message: 'no AI account is connected' }, model: '', ms: 0 };
      if (a.provider === 'anthropic') return createApiRunner({ client: new Anthropic({ apiKey: a.key, authToken: null, baseURL: a.base, timeout: API_TIMEOUT_MS, maxRetries: 1 }) }).run({ ...turn, model: a.model });
      if (a.provider === 'local') return createOllamaRunner({ url: a.base.replace(/\/v1$/, ''), model: a.model }).run(turn);
      return runChat(a, turn);
    },
  };
}
