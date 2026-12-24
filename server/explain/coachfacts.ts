import { ratingText, sectionOfTheme } from '../../shared/ratings';
import { db } from '../db/index';
import { sectionRatings } from '../model/ratings';
import {
  themeWeaknesses, getRating, computeCalibration, doseStatus, dueThemes,
} from '../model/index';

const THEME_LABEL: Record<string, string> = {
  fork: 'forks', pin: 'pins', skewer: 'skewers', hangingPiece: 'hanging pieces',
  discoveredAttack: 'discovered attacks', trappedPiece: 'trapped pieces', sacrifice: 'sacrifices',
  backRankMate: 'back-rank mates', deflection: 'deflection', attraction: 'attraction',
  defensiveMove: 'defensive moves', quietMove: 'quiet moves', promotion: 'promotion tactics',
  rookEndgame: 'rook endgames', pawnEndgame: 'pawn endgames', queenEndgame: 'queen endgames',
  queenRookEndgame: 'queen and rook endgames',
  bishopEndgame: 'bishop endgames', knightEndgame: 'knight endgames', endgame: 'endgames',
  advantage: 'converting advantages', crushing: 'finishing won games', exposedKing: 'exposed king',
  kingsideAttack: 'kingside attacks', queensideAttack: 'queenside attacks', mate: 'mating attacks',
  doubleCheck: 'double checks', clearance: 'clearance', interference: 'interference',
  intermezzo: 'in-between moves', zugzwang: 'zugzwang', xRayAttack: 'x-ray attacks',
  capturingDefender: 'removing the defender', overloading: 'overloaded pieces',
};
export function humanizeTheme(raw: string): string {
  const t = raw.replace(/^allowed:/, '');
  return THEME_LABEL[t] ?? t.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
}

const OPENING_ALIASES: [RegExp, string][] = [
  [/caro.?kann/i, 'Caro'], [/sicilian/i, 'Sicilian'], [/french/i, 'French'],
  [/ruy.?lopez|spanish/i, 'Ruy Lopez'], [/italian|giuoco/i, 'Italian'],
  [/queen'?s? gambit|qgd|qga/i, 'Queens Gambit'], [/london/i, 'London'],
  [/king'?s? indian|kid/i, 'Kings Indian'], [/nimzo/i, 'Nimzo'],
  [/scandinavian/i, 'Scandinavian'], [/pirc/i, 'Pirc'], [/vienna/i, 'Vienna'],
  [/scotch/i, 'Scotch'], [/english/i, 'English'], [/slav/i, 'Slav'],
  [/grunfeld|grünfeld/i, 'Grunfeld'], [/benoni/i, 'Benoni'], [/dutch/i, 'Dutch'],
  [/catalan/i, 'Catalan'], [/petroff|petrov|russian/i, 'Petrov'],
  [/bishop'?s? opening/i, 'Bishops Opening'], [/four knights/i, 'Four Knights'],
  [/philidor/i, 'Philidor'], [/alekhine/i, 'Alekhine'], [/kings gambit|king'?s? gambit/i, 'Kings Gambit'],
  [/reti|réti/i, 'Reti'], [/bird/i, 'Bird'], [/larsen|nimzowitsch.?larsen/i, 'Larsen'],
];

interface OpeningRow {
  color: string; opening_name: string; n: number; w: number; d: number; l: number; acc: number | null;
}
function fmtOpening(o: OpeningRow): string {
  const wr = Math.round((100 * o.w) / o.n);
  const acc = o.acc != null ? `, avg accuracy ${o.acc.toFixed(1)}%` : '';
  return `${o.opening_name} as ${o.color}: ${o.n} games, ${o.w}W/${o.d}D/${o.l}L (${wr}% win rate)${acc}`;
}

function openingsMatching(fragment: string): OpeningRow[] {
  return db.prepare(`
    SELECT color, opening_name,
           COUNT(*) n, SUM(result='win') w, SUM(result='draw') d, SUM(result='loss') l,
           AVG(accuracy) acc
    FROM rated_games
    WHERE opening_name LIKE ? AND time_class IN ('rapid','blitz')
    GROUP BY color, opening_name
    HAVING n >= 3
    ORDER BY n DESC LIMIT 6`).all(`%${fragment}%`) as OpeningRow[];
}

function openingExtremes(): { worst: OpeningRow[]; best: OpeningRow[] } {
  const rows = db.prepare(`
    SELECT color, opening_name,
           COUNT(*) n, SUM(result='win') w, SUM(result='draw') d, SUM(result='loss') l,
           AVG(accuracy) acc
    FROM rated_games
    WHERE opening_name IS NOT NULL AND time_class IN ('rapid','blitz')
    GROUP BY color, opening_name
    HAVING n >= 8`).all() as OpeningRow[];
  const scored = rows.map((r) => ({ r, wr: (r.w + 0.5 * r.d) / r.n }));
  scored.sort((a, b) => a.wr - b.wr);
  return {
    worst: scored.slice(0, 4).map((s) => s.r),
    best: scored.slice(-3).reverse().map((s) => s.r),
  };
}

function rapidRatingTrend() {
  const rows = db.prepare(`
    SELECT user_rating AS r, end_time AS t FROM rated_games
    WHERE time_class='rapid' AND user_rating IS NOT NULL
    ORDER BY end_time DESC LIMIT 60`).all() as { r: number; t: number }[];
  if (!rows.length) return null;
  const current = rows[0].r;
  const recent = rows.slice(0, 20);
  const older = rows.slice(20, 40);
  const avg = (xs: { r: number }[]) => xs.reduce((s, x) => s + x.r, 0) / xs.length;
  const recentAvg = Math.round(avg(recent));
  const olderAvg = older.length ? Math.round(avg(older)) : null;
  const delta = olderAvg != null ? recentAvg - olderAvg : null;

  const peakRow = db.prepare(`
    SELECT MAX(user_rating) p FROM rated_games
    WHERE time_class='rapid' AND user_rating IS NOT NULL`).get() as { p: number | null };
  const peak = peakRow.p ?? current;
  return { current, recentAvg, olderAvg, delta, peak, sample: rows.length };
}

function phaseProfile() {
  const rows = db.prepare(`
    SELECT m.phase, m.severity, COUNT(*) n FROM rated_mistakes m JOIN games g ON g.id = m.game_id
    WHERE m.phase IS NOT NULL AND g.time_class IN ('rapid','blitz') GROUP BY m.phase, m.severity`).all() as
    { phase: string; severity: string; n: number }[];
  const byPhase: Record<string, { blunder: number; mistake: number; inaccuracy: number; total: number }> = {};
  for (const r of rows) {
    const p = (byPhase[r.phase] ??= { blunder: 0, mistake: 0, inaccuracy: 0, total: 0 });
    if (r.severity in p) (p as any)[r.severity] += r.n;
    p.total += r.n;
  }
  const analyzed = (db.prepare(`SELECT COUNT(*) c FROM rated_games WHERE analyzed=1 AND time_class IN ('rapid','blitz')`).get() as any).c || 0;
  return { byPhase, analyzedGames: analyzed };
}

export interface CoachFacts {
  block: string;
  hasData: boolean;
  weakestTheme: string | null;
  weakestOpening: OpeningRow | null;
}

export function assembleCoachFacts(question: string): CoachFacts {
  const q = (question || '').toLowerCase();
  const lines: string[] = [];

  const rating = rapidRatingTrend();
  if (rating) {
    let s = `RATING (chess.com rapid): current ${rating.current}, peak ${rating.peak}. `
      + `Recent-20-game average ${rating.recentAvg}`;
    if (rating.olderAvg != null && rating.delta != null) {
      const dir = rating.delta > 0 ? `up ${rating.delta}` : rating.delta < 0 ? `down ${-rating.delta}` : 'flat';
      s += `, versus the prior 20-game average ${rating.olderAvg} (${dir}).`;
    } else s += '.';
    lines.push(s);
  }
  const std = getRating('standard');
  lines.push(`PUZZLE RATING (tactics track): ${Math.round(std.rating)} (±${Math.round(std.rd)} uncertainty), ${std.games} rated attempts.`);

  const weaknesses = themeWeaknesses().filter((w) => w.score > 0).slice(0, 6);
  let weakestTheme: string | null = null;
  if (weaknesses.length) {
    weakestTheme = weaknesses[0].theme;
    const rated = new Map(sectionRatings().map((x) => [x.id, x]));
    const parts = weaknesses.map((w) => {
      const share = `${(w.costShare * 100).toFixed(1)}% of the win probability he lost in analysed games`;

      const id = sectionOfTheme(w.theme), r = id && rated.get(id);
      const puzzles = r ? `his rating on it is ${ratingText(r)} (±${r.rd}) over ${r.n} first answers` : 'no rated answers on it yet';
      return `${humanizeTheme(w.theme)} (${share}; ${puzzles})`;
    });
    lines.push(`TOP TRAINING THEMES (ranked by game cost x probability he is weaker on it in puzzles): ${parts.join('; ')}.`);
  } else {
    lines.push('TOP WEAKNESSES: not enough analyzed data yet to rank tactical weaknesses.');
  }

  const matchedFragments = OPENING_ALIASES.filter(([re]) => re.test(q)).map(([, frag]) => frag);
  const askedOpenings: OpeningRow[] = [];
  for (const frag of matchedFragments) askedOpenings.push(...openingsMatching(frag));
  if (askedOpenings.length) {
    lines.push(`OPENINGS YOU ASKED ABOUT: ${askedOpenings.map(fmtOpening).join('; ')}.`);
  }
  const { worst, best } = openingExtremes();
  const weakestOpening = worst[0] ?? null;
  if (worst.length) lines.push(`WORST-SCORING OPENINGS (min 8 games): ${worst.map(fmtOpening).join('; ')}.`);
  if (best.length) lines.push(`BEST-SCORING OPENINGS (min 8 games): ${best.map(fmtOpening).join('; ')}.`);

  const phase = phaseProfile();
  const order = ['opening', 'middlegame', 'endgame'];
  const phaseParts = order.filter((p) => phase.byPhase[p]).map((p) => {
    const b = phase.byPhase[p];
    const perGame = phase.analyzedGames ? (b.blunder / phase.analyzedGames).toFixed(2) : '?';
    return `${p}: ${b.blunder} blunders, ${b.mistake} mistakes, ${b.inaccuracy} inaccuracies (${perGame} blunders/analyzed-game)`;
  });
  if (phaseParts.length) {
    lines.push(`MISTAKES BY PHASE (across ${phase.analyzedGames} analyzed games): ${phaseParts.join('; ')}.`);
  }

  const coach = db.prepare(`
    SELECT COUNT(*) n, SUM(result='win') w, SUM(result='draw') d, SUM(result='loss') l
    FROM coach_games WHERE result IN ('win','draw','loss')`).get() as any;
  if (coach && coach.n > 0) {
    lines.push(`SPARRING RECORD (vs the practice engine): ${coach.n} games, ${coach.w}W/${coach.d}D/${coach.l}L.`);
  }

  const dose = doseStatus();
  const dueList = (dueThemes?.() ?? []) as any[];
  const dueThemeStr = dueList.length
    ? ` The due cards emphasize: ${dueList.slice(0, 5).map((t: any) => humanizeTheme(typeof t === 'string' ? t : t.theme)).join(', ')}.`
    : '';
  lines.push(`SPACED-REPETITION QUEUE: ${dose.remainingToday} drill card(s) left in today's dose (${dose.done}/${dose.cap} done, ${dose.backlog} in the long-term backlog).${dueThemeStr}`);

  try {
    const cal = computeCalibration();
    const s = cal.standard;
    if (s && s.brier != null && s.n >= 10) {
      lines.push(`MODEL CALIBRATION (tactics): Brier score ${s.brier.toFixed(3)} over ${s.n} attempts (lower is better; ~0.25 is chance, <0.20 is well-calibrated).`);
    }
  } catch {  }

  const block = lines.join('\n');
  return {
    block,

    hasData: rating != null || std.games > 0 || phase.analyzedGames > 0,
    weakestTheme,
    weakestOpening,
  };
}

export function suggestedQuestions(): string[] {
  const out: string[] = [];
  const facts = assembleCoachFacts('');
  if (facts.weakestOpening) {
    out.push(`Why am I losing with the ${facts.weakestOpening.opening_name} as ${facts.weakestOpening.color}?`);
  }
  if (facts.weakestTheme) {
    out.push(`How do I fix my problem with ${humanizeTheme(facts.weakestTheme)}?`);
  }
  out.push('What should I study this week?');
  out.push('Which phase of the game costs me the most points?');
  out.push('Is my rating trending up or down lately?');
  out.push('What are my three biggest weaknesses right now?');

  return [...new Set(out)].slice(0, 6);
}
