import type { Answer, AnswerSentence } from './types';

export const MAX_SENTENCES = 12;

export const ANSWER_SCHEMA = {
  type: 'object',
  properties: {
    sentences: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          about: {
            type: 'object',
            properties: {
              ply: { type: ['integer', 'null'] },
              call: { type: ['string', 'null'] },
            },
            required: ['ply', 'call'],
            additionalProperties: false,
          },
        },
        required: ['text', 'about'],
        additionalProperties: false,
      },
    },
    showLine: { type: ['string', 'null'] },
  },
  required: ['sentences', 'showLine'],
  additionalProperties: false,
} as const;

function sentenceOf(x: unknown): AnswerSentence | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as { text?: unknown; about?: unknown };
  if (typeof o.text !== 'string' || !o.text.trim()) return null;
  let about: AnswerSentence['about'] = null;
  if (o.about && typeof o.about === 'object') {
    const a = o.about as { ply?: unknown; call?: unknown };
    const ply = Number.isInteger(a.ply) ? (a.ply as number) : undefined;
    const call = typeof a.call === 'string' && a.call.trim() ? a.call.trim() : undefined;
    if (ply !== undefined || call !== undefined) about = { ...(ply !== undefined ? { ply } : {}), ...(call !== undefined ? { call } : {}) };
  }
  return { text: o.text.trim(), about };
}

export function answerFromObject(x: unknown): Answer | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as { sentences?: unknown; showLine?: unknown };
  if (!Array.isArray(o.sentences)) return null;
  const sentences = o.sentences.map(sentenceOf).filter((s): s is AnswerSentence => !!s).slice(0, MAX_SENTENCES);
  if (!sentences.length) return null;
  return { sentences, showLine: typeof o.showLine === 'string' && o.showLine.trim() ? o.showLine.trim() : null };
}

export function jsonInText(text: string): unknown {
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidates = fence ? [fence[1]] : [];
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a >= 0 && b > a) candidates.push(text.slice(a, b + 1));
  for (const c of candidates) {
    try { return JSON.parse(c.trim()); } catch {  }
  }
  return null;
}

export function parseAnswer(raw: unknown): Answer | null {
  if (typeof raw === 'string') return answerFromObject(jsonInText(raw));
  return answerFromObject(raw);
}
