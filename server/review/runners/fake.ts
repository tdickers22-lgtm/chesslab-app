import fs from 'node:fs';
import type { Answer, Runner, RunnerResult, RunnerTurn, Trace } from '../types';

export interface FakeTurn {
  calls?: Array<{ name: string; input: Record<string, unknown> }>;

  answer?: Answer | ((trace: Trace, turn: RunnerTurn) => Answer | null) | null;

  error?: { kind: 'quota' | 'auth' | 'timeout' | 'error'; message: string } | null;

  delayMs?: number;
}

export function promptPly(prompt: string): number | null {
  const m = /The question is about ply (\d+)/.exec(prompt);
  return m ? Number(m[1]) : null;
}

function defaultTurn(turn: RunnerTurn): FakeTurn {
  const allow = turn.session.allowed();
  if (allow.length === 1 && allow[0] === 'my_history') {
    return {
      calls: [{ name: 'my_history', input: {} }],
      answer: (trace) => (trace.results.some((r) => r.id === 'hist1')
        ? { sentences: [{ text: 'In your recent games your winning chances drop by {n:hist1.m1.value} points per move in the opening.', about: { call: 'hist1' } }], showLine: null }
        : null),
    };
  }
  const ply = promptPly(turn.prompt);
  if (ply) {
    return {
      calls: [{ name: 'refute', input: { ply } }],
      answer: (trace) => {
        const r = trace.results.find((x) => x.id === 'rf1');
        if (!r) return null;
        const sentences: Answer['sentences'] = [
          { text: 'After this move the engine expects {line:rf1.L1}.', about: { call: 'rf1' } },
        ];
        if ('esBefore' in r.fields) sentences.push({ text: 'Your winning chances were {n:rf1.esBefore} with best play and {n:rf1.esAfter} after it.', about: { call: 'rf1' } });
        if (r.lines.some((l) => l.id === 'rf1.best')) sentences.push({ text: 'The engine preferred {line:rf1.best}.', about: { call: 'rf1' } });
        return { sentences, showLine: 'rf1.L1' };
      },
    };
  }
  return {
    calls: [{ name: 'evaluate', input: { lines: 1 } }],
    answer: (trace) => (trace.results.some((r) => r.id === 'ev1')
      ? { sentences: [{ text: 'The engine\'s best line here is {line:ev1.L1}, at {eval:ev1}.', about: { call: 'ev1' } }], showLine: 'ev1.L1' }
      : null),
  };
}

function defaultDelayMs(): number {
  const n = Number(process.env.CHESSLAB_REVIEW_FAKE_DELAY_MS);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function loadScriptFile(): FakeTurn[] | null {
  const f = process.env.CHESSLAB_REVIEW_FAKE_SCRIPT;
  if (!f) return null;
  try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(j) ? j as FakeTurn[] : null; } catch { return null; }
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); }, { once: true });
});

export function createFakeRunner(script?: FakeTurn[] | null): Runner & { turns: number } {
  const turns = script ?? loadScriptFile();
  const runner = {
    name: 'fake' as const,
    model: 'fake',
    turns: 0,
    async run(turn: RunnerTurn): Promise<RunnerResult> {
      const t0 = Date.now();
      const step = turns ? turns[runner.turns] ?? turns[turns.length - 1] : { ...defaultTurn(turn), delayMs: defaultDelayMs() };
      runner.turns++;
      try {
        if (step.delayMs) await sleep(step.delayMs, turn.signal);
      } catch {
        return { answer: null, raw: null, error: { kind: 'aborted', message: 'the request was cancelled' }, model: 'fake', ms: Date.now() - t0 };
      }
      if (step.error) return { answer: null, raw: null, error: step.error, model: 'fake', ms: Date.now() - t0 };
      turn.onEvent?.({ type: 'status', message: 'thinking' });
      for (const c of step.calls ?? []) {
        turn.onEvent?.({ type: 'tool', tool: c.name });
        const out = await turn.session.call(c.name, c.input);
        turn.onEvent?.({ type: 'tool', tool: c.name, id: out.result.id, ok: out.result.ok, ms: out.result.ms });
      }
      const answer = typeof step.answer === 'function' ? step.answer(turn.session.trace, turn) : step.answer ?? null;
      return {
        answer, raw: answer,
        error: answer ? null : { kind: 'error', message: 'the fake script gave no answer' },
        model: 'fake', ms: Date.now() - t0,
      };
    },
  };
  return runner;
}
