import type { ToolDef } from './index';

export const checkAnswerTool: ToolDef = {
  name: 'check_answer',
  prefix: 'chk',
  description: 'Checks a draft answer exactly as the final answer will be checked: tokens are filled in and every sentence goes through the claim checker. Returns each sentence as checked, general or dropped, with the reasons. Call it before finishing and fix or remove dropped sentences.',
  inputSchema: {
    type: 'object',
    properties: {
      sentences: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            about: { type: 'object', properties: { ply: { type: 'integer' }, call: { type: 'string' } }, additionalProperties: false },
          },
          required: ['text'],
          additionalProperties: false,
        },
      },
      showLine: { type: 'string' },
    },
    required: ['sentences'],
    additionalProperties: false,
  },
  async run(input, env, id) {
    if (!env.checkAnswer) return env.fail(id, 'check_answer', null, 'the checker is not available in this turn');
    const report = env.checkAnswer(input);
    return {
      id, tool: 'check_answer', ok: true, fen: null,
      output: { id, ...report },
      facts: [], lines: [], fields: {}, evalOf: null, ms: 0,
    };
  },
};
