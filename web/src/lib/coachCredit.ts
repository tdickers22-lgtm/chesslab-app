import type { ReviewAnswer } from './reviewApi';

export const BACKEND_WORDS: Record<string, string> = {
  cli: 'Claude', api: 'Claude', codex: 'GPT-6.2 Astra', ollama: 'the local model', fake: 'the test backend', card: 'the engine card',
};

export interface AnswerCredit {

  who: string;

  answered: boolean;

  rerouted: string | null;

  errorNote: string | null;

  footer: string;
}

type Credited = Pick<ReviewAnswer, 'backend' | 'model' | 'fallback' | 'error' | 'rerouted' | 'answeredBy' | 'latencyMs' | 'toolCalls'>;

const noStop = (s: string) => s.trim().replace(/[.\s]+$/, '');

export function answerCredit(a: Credited): AnswerCredit {
  const who = a.answeredBy ?? BACKEND_WORDS[a.backend] ?? a.backend;
  const byModel = a.backend !== 'card';
  const failed = byModel && a.fallback && a.error != null;
  const answered = !failed;
  const reason = a.rerouted && byModel ? noStop(a.rerouted.reason) : null;
  let rerouted: string | null = null;
  if (reason) rerouted = answered ? `Answered by ${who}: ${reason}.` : `${reason}. ${who} did not answer: ${noStop(a.error!.message)}.`;
  const errorNote = a.fallback && a.error && !(reason && failed) ? a.error.message : null;
  const model = a.model ? ` (${a.model})` : '';
  const secs = (a.latencyMs / 1000).toFixed(1);
  const calls = `${a.toolCalls} tool call${a.toolCalls === 1 ? '' : 's'}`;
  const footer = answered
    ? `Answered by ${who}${model} in ${secs} s, ${calls}${reason ? `, because ${reason}` : ''}.`
    : `No answer from ${who}${model} after ${secs} s, ${calls}.`;
  return { who, answered, rerouted, errorNote, footer };
}

export function coachErrorText(err: unknown): string {
  if (err instanceof TypeError) return 'The connection to the Coach dropped.';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return msg.trim() || 'The Coach could not answer.';
}
