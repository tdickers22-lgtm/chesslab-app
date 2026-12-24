import { parseAnswer } from '../schema';
import { promptPly } from './fake';
import type { Runner, RunnerResult, RunnerTurn } from '../types';

export const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
export const OLLAMA_MODEL = process.env.CHESSLAB_EXPLAIN_MODEL || 'llama3.1:8b';
const TIMEOUT_MS = Math.max(5_000, Number(process.env.OLLAMA_TIMEOUT_MS) || 60_000);

const PHRASE = `You turn chess engine results into 2 or 3 short sentences for the player, in the second person. Use ONLY these tokens for moves, lines, numbers and evaluations, copied exactly: {line:ID}, {eval:ID}, {n:ID.field}. Never type a move, a number or an evaluation yourself. No dashes. Reply with JSON only: {"sentences":[{"text":"...","about":{"ply":null,"call":"ID"}}],"showLine":"ID"}.`;

export function createOllamaRunner({ url = OLLAMA_URL, model = OLLAMA_MODEL }: { url?: string; model?: string } = {}): Runner {
  return {
    name: 'ollama',
    model,
    async run(turn: RunnerTurn): Promise<RunnerResult> {
      const t0 = Date.now();
      const done = (r: Partial<RunnerResult>): RunnerResult => ({ answer: null, raw: null, error: null, model, ms: Date.now() - t0, ...r });
      const ply = promptPly(turn.prompt);
      const allow = turn.session.allowed();
      const call = allow.length === 1 && allow[0] === 'my_history' ? { name: 'my_history', input: {} }
        : ply ? { name: 'refute', input: { ply } } : { name: 'evaluate', input: { lines: 1 } };
      turn.onEvent?.({ type: 'tool', tool: call.name });
      const out = await turn.session.call(call.name, call.input);
      if (!out.result.ok) return done({ error: { kind: 'error', message: out.result.error ?? 'tool failed' } });
      const tokens = [
        ...out.result.lines.map((l) => `{line:${l.id}}`),
        ...(out.result.evalOf ? [`{eval:${out.result.id}}`] : []),
        ...Object.keys(out.result.fields).map((f) => `{n:${out.result.id}.${f}}`),
      ];
      const user = `Question: ${turn.prompt.split('Question from the player:').pop()?.trim() ?? ''}\nTool result ${out.result.id}: ${out.text}\nTokens you may use: ${tokens.join(' ')}`;
      let res: Response;
      try {
        res = await fetch(`${url}/api/chat`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: turn.signal ?? AbortSignal.timeout(TIMEOUT_MS),
          body: JSON.stringify({ model, stream: false, format: 'json', options: { temperature: 0.2, num_predict: 300 }, messages: [{ role: 'system', content: PHRASE }, { role: 'user', content: user }] }),
        });
      } catch (err) {
        return done({ error: { kind: (err as Error).name === 'AbortError' ? 'aborted' : 'unavailable', message: `Ollama is not reachable at ${url}` } });
      }
      if (!res.ok) return done({ error: { kind: 'unavailable', message: `Ollama answered ${res.status} (is ${model} pulled?)` } });
      const j = await res.json().catch(() => null) as { message?: { content?: string } } | null;
      const text = j?.message?.content ?? '';
      const answer = parseAnswer(text);
      return done({ answer, raw: text, error: answer ? null : { kind: 'error', message: 'the local model did not return an answer object' } });
    },
  };
}
