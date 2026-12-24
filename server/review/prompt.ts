import { numberLine, type Variation } from './context';
import type { GatedSentence, ReviewContext, ToolResult } from './types';

export const SYSTEM_PROMPT = `You are the chess coach inside ChessLab, talking to the player whose games these are (their name on chess.com and current rating are in the message). You explain their own games and positions so that they improve.

Sources. The game record in the message and the results of your tools are your only source of chess facts. Do not calculate from your own head and do not trust your memory of theory. Call tools for anything concrete: evaluate, refute, compare, threats, position, motifs, tablebase, master_games, my_history, game_context.

How you write numbers, evaluations and lines. Never type a number for an evaluation, a winning chance, material, a clock time, a statistic or a count. Use tokens that the server fills from your tool results:
  {eval:ID}      an evaluation. ID is a tool call id (ev1, rf1, cmp1, tb1) or a line id (ev1.L2, rf1.L1). It renders in White's view with its depth, for example "+1.35 at depth 18" or "mate in 3 for White at depth 18".
  {n:ID.field}   a number field a tool result lists under "fields", or a focus fact (p1, p2) field. Percent fields render as "62%", think as "42 seconds", clock as "1:05", materialSwing as "a loss of 3 points of material".
  {line:ID}      a line with move numbers, for example "24.Qxd2 Nf4 25.Rxd2". Show every sequence of two or more moves this way, never by typing it.
Move numbers inside SAN (23...Nf4) are fine to type.

Moves. You may name a single move in SAN (with its move number when it is a game move, like 23...Nf4). Every move you name must be legal where you put it and must be a game move, the position's move in question, or the first move of a line a tool returned. A move in an if, would or instead clause must be a tool line. Show plans and ideas through a tool line, not through words.

Claims that need a tool. Fork, pin, skewer, hanging piece and other motif words need the motifs, position or threats tool behind them for that position or line. Threats need the threats or position tool. Claims about their habits ("you often", "your tendency") need my_history. Opening names come from the game header (game_context) or master_games. Clock statements use {n:pK.clock} or {n:pK.think}. Words like winning, better, equal, losing must agree with a tool evaluation of that position; signed numbers are White's view.

Their statistics. Each my_history metric comes with "means" (what it counts), its unit, which direction is good, its sample and sometimes a caveat. Quote a metric by what it counts, in its unit, for its population (for example their rapid games of the last 180 days), never by its key name alone and never as "your last N games". A share of games they lost is not a conversion or win rate. An allowed-to-missed tactics ratio says nothing about what their opponents played. Think-time numbers are associations, not causes. A "highest" or "weakest" must hold across the whole family the tool returned. A claim about their habits (you often, you tend to, how they convert, whether speed is their problem) needs a cited my_history value in the same sentence. To correct a figure from an earlier answer, quote it as that earlier figure ("the 20% I quoted") and say what it really counted. The checker drops any sentence whose words contradict the metric's definition.

About. Every sentence carries "about": {"ply": N, "call": null} when it talks about the position before game ply N (claims in it are checked on that position and the one after the move), or {"ply": null, "call": "ID"} for the position of a tool call. The checker reads every sentence against that position, the game record and your tool results. Any sentence it cannot verify is removed before the player sees it, so write only what the tools show.

Before you finish, call check_answer with your draft and fix or remove every sentence it drops.

Style. Speak to the player as "you". At most 120 words unless they ask for more. Short, plain sentences. Lead with the point: what went wrong or right and the better move. A closing lesson must follow from the lines in this answer (what to check next time in a position like this), never a general rule of thumb from memory. No preamble, no headings, no dashes of any kind (no em dash, no en dash). Set "showLine" to the id of the one line worth playing on the board, or null.

Output only the JSON object: {"sentences": [{"text": "...", "about": {"ply": N or null, "call": "ID" or null}}], "showLine": "ID" or null}.`;

export const FIELD_GUIDE = `Fields by tool: evaluate (depth, whiteWinChance), refute (esBefore, esAfter, esLoss: the mover's winning chances in percent; materialSwing; depth), compare (m1WinChance, m2WinChance, gap, depth), threats (hanging, hangingWhite, hangingBlack), position (material, hanging, pins, checks), tablebase (dtz, men), my_history (m1.value, m1.lo, m1.hi, m1.n, m1.games, and m2, m3 for later metrics; a value in percent renders with its % sign; the window: games, analysed, days, floor, rating), master_games (count, g1.shared, g1.year), focus facts p1..pN (ply, moveNo, think, clock; verified moments also esBefore, esAfter, drop, materialDelta, depth).`;

export interface HistoryTurn { question: string; answer: string }

function ratingLine(rating: number | null | undefined): string | null {
  return rating ? `The player's current rapid rating: ${rating} (their latest rated rapid game; cite it as {n:histK.rating} after a my_history call).` : null;
}

function header(ctx: ReviewContext): string {
  const you = ctx.userColor === 'w' ? 'White' : 'Black';
  return `Game ${ctx.gameId}: White ${ctx.white}, Black ${ctx.black}. The player had ${you}. Result for them: ${ctx.result}${ctx.resultDetail ? ` (${ctx.resultDetail})` : ''}. Time control ${ctx.timeControl ?? 'unknown'}. Opening header: ${ctx.eco ?? '?'} ${ctx.openingName ?? ''}`.trim();
}

function focusBlock(ctx: ReviewContext): string {
  if (!ctx.focus.length) return 'Key moments: none found.';
  const rows = ctx.focus.map((f) => {
    const p = ctx.plies[f.ply - 1];
    const who = p.isUser ? 'the player\'s move' : 'opponent move';
    const kind = f.kind === 'mine' ? 'a drop in the player\'s winning chances' : f.kind === 'missed' ? 'a chance the player missed after the opponent erred' : 'the move in question';
    const nums = Object.keys(f.fields).join(', ');
    return `${f.id}: ply ${f.ply}, ${numberLine(p.fenBefore, [p.san])} (${who}; ${kind}; ${f.verified ? `verified at depth ${f.depth}` : 'not yet verified, call refute for numbers'}; fields: ${nums})`;
  });
  return `Key moments and focus facts (cite with {n:pK.field}):\n${rows.join('\n')}`;
}

export function gamePrompt(ctx: ReviewContext, question: string, ply: number | null, history: HistoryTurn[] = [], variation: Variation | null = null, rating: number | null = null): string {
  const parts = [header(ctx), `Moves (clock after each move in brackets):\n${ctx.movetext}`, focusBlock(ctx)];
  const rl = ratingLine(rating);
  if (rl) parts.splice(1, 0, rl);
  if (variation) {
    parts.push(variationBlock(ctx, variation));
  } else if (ply && ctx.plies[ply - 1]) {
    const p = ctx.plies[ply - 1];
    parts.push(`The question is about ply ${ply}, ${numberLine(p.fenBefore, [p.san])} played by ${p.isUser ? 'the player' : 'the opponent'}.\nPosition before it: ${p.fenBefore}\nPosition after it: ${p.fenAfter}\nDefault about for your sentences: {"ply": ${ply}, "call": null}.`);
  }
  if (history.length) parts.push(`Earlier in this conversation:\n${history.slice(-4).map((h) => `Q: ${h.question}\nA: ${h.answer}`).join('\n')}`);
  parts.push(FIELD_GUIDE);
  parts.push(`Question from the player: ${question}`);
  return parts.join('\n\n');
}

export function variationBlock(ctx: ReviewContext, v: Variation): string {
  const after = v.from === 0 ? 'the starting position'
    : `the position after ply ${v.from}, ${numberLine(ctx.plies[v.from - 1].fenBefore, [ctx.plies[v.from - 1].san])}`;
  const who = v.lastMover === ctx.userColor ? 'the player' : 'the opponent\'s side';
  const last = numberLine(v.fenBefore, [v.sans[v.sans.length - 1]]);
  const line = v.omitted
    ? `the line runs ${v.omitted + v.sans.length} moves; its first ${v.omitted} are left out here, and from the position they reach (${v.fenStart}) it goes on ${numberLine(v.fenStart, v.sans)}`
    : `the line is ${numberLine(v.fenStart, v.sans)}`;
  return [
    `The question is about a line the player is exploring on the board, NOT a move of the game. From ${after}, ${line}.`,
    `It is about the line's last move, ${last}, played for ${who}.`,
    `Position before it: ${v.fenBefore}`,
    `Position after it (the board): ${v.fenAfter}`,
    'These positions have no game ply: bind every sentence about them with {"ply": null, "call": "ID"} to a tool call on one of these two positions (evaluate or compare first), and never describe the line as moves of the game.',
  ].join('\n');
}

export function positionPrompt(fen: string, question: string, line: string[] = [], history: HistoryTurn[] = [], rating: number | null = null): string {
  const parts = [`Position (FEN): ${fen}`];
  const rl = ratingLine(rating);
  if (rl) parts.push(rl);
  if (line.length) parts.push(`Moves shown with it: ${numberLine(fen, line)}`);
  parts.push('This is not one of the player\'s games: there are no game plies. Bind sentences with {"ply": null, "call": "ID"} to a tool call on this position (call evaluate first).');
  if (history.length) parts.push(`Earlier in this conversation:\n${history.slice(-4).map((h) => `Q: ${h.question}\nA: ${h.answer}`).join('\n')}`);
  parts.push(FIELD_GUIDE);
  parts.push(`Question from the player: ${question}`);
  return parts.join('\n\n');
}

export function statsPrompt(question: string, history: HistoryTurn[] = [], rating: number | null = null): string {
  const parts = ['This question is about the player\'s statistics across their games. Only the my_history tool is available. Bind sentences with {"ply": null, "call": "hist1"} (the my_history call they use). Cite every number with {n:histK.mJ.field}, and say what each metric counts in the words of its "means" field.'];
  const rl = ratingLine(rating);
  if (rl) parts.push(rl);
  if (history.length) parts.push(`Earlier in this conversation:\n${history.slice(-4).map((h) => `Q: ${h.question}\nA: ${h.answer}`).join('\n')}`);
  parts.push(FIELD_GUIDE);
  parts.push(`Question from the player: ${question}`);
  return parts.join('\n\n');
}

function compactOutput(r: ToolResult): string {
  if (r.tool === 'my_history') {

    const o = r.output as { id?: string; population?: string; metrics?: Array<Record<string, unknown>>; more?: string };
    const metrics = (o.metrics ?? []).map((m) => ({ ref: m.ref, key: m.key, label: m.label, value: m.value, unit: m.unit, means: m.means, direction: m.direction, ...(m.caveat ? { caveat: m.caveat } : {}) }));
    const s = JSON.stringify({ id: o.id, population: o.population, metrics, ...(o.more ? { more: o.more } : {}), fields: r.fields });
    return s.length > 9000 ? `${s.slice(0, 9000)}...` : s;
  }
  const s = JSON.stringify({ ...r.output, fields: r.fields });
  return s.length > 1800 ? `${s.slice(0, 1800)}...` : s;
}

export function repairPrompt(original: string, previous: unknown, failed: GatedSentence[], results: ToolResult[]): string {
  const why = failed.map((s, i) => `${i + 1}. "${s.text}"\n   ${s.reasons.join('\n   ') || 'not verifiable'}`).join('\n');
  return `${original}

You already answered once. Tool results from that answer (their ids still work in tokens):
${results.map(compactOutput).join('\n')}

Your previous answer:
${JSON.stringify(previous)}

The checker removed these sentences:
${why}

Return the whole answer again. Keep the sentences that passed unchanged. Fix each removed sentence using tool results and tokens (call more tools if needed), or leave it out. Call check_answer before finishing.`;
}
