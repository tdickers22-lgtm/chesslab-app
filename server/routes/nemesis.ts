import { Router } from 'express';
import { Chess } from 'chess.js';
import { db, getMeta, setMeta } from '../db/index';
import { addCard } from '../model/index';
import { posKey } from '../repertoire/tree';
import { SPAR_META_KEY } from '../coach/book';
import { moveCost, type MoveCost } from '../../shared/score';
import type { Color } from '../../shared/types';

const router = Router();

const TIME_CLASSES = "('rapid','blitz','daily')";

interface TheoryLine { name: string; sans: string[]; why: Record<number, string> }

interface SystemDef {
  id: string;
  label: string;
  title: string;
  userColor: Color;
  coachColor: Color;
  plan: string;
  gamesWhere: string;
  lines: TheoryLine[];
  sparLines: string[][];
}

const ANTI_LONDON: TheoryLine[] = [
  {
    name: 'Main line: …c5 & …Qb6, trade queens, own the a-file',
    sans: ['d4', 'd5', 'Bf4', 'c5', 'e3', 'Nc6', 'c3', 'Qb6', 'Qb3', 'c4', 'Qxb6', 'axb6', 'Nd2', 'b5', 'Ngf3', 'b4', 'Be2', 'e6'],
    why: {
      3: 'Hit the centre at once: Bf4 walked away from b2, and every London plan is slower than this.',
      7: 'The point of the whole system: b2 is loose. White must spend a move (Qb3/Qc1/b3) on defense instead of development.',
      9: 'Grab space with tempo. After the forced queen trade you get the open a-file and a free queenside attack, with zero risk.',
      11: 'Recapture TOWARD the rook: the a-file is open and Ra8 is already working. This endgame is simply pleasant for Black.',
      13: 'Roll the pawns: …b4 pries White open while the "London attack" never gets started without queens.',
      15: 'Keep pushing: cxb4 leaves c3 backward on an open file; ignoring it lets …b3 or …bxc3 wreck the queenside.',
    },
  },
  {
    name: 'Same squeeze vs the 2.Nf3 move order',
    sans: ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4', 'c5', 'e3', 'Nc6', 'c3', 'Qb6', 'Qb3', 'c4', 'Qxb6', 'axb6', 'Nbd2', 'b5', 'Be2', 'b4'],
    why: {
      5: 'Same recipe regardless of move order: the moment Bf4 appears, …c5 and …Qb6 are the test. With knights on f3/f6 nothing changes.',
    },
  },
  {
    name: 'If White keeps queens on: 5.Qc1',
    sans: ['d4', 'd5', 'Bf4', 'c5', 'e3', 'Nc6', 'c3', 'Qb6', 'Qc1', 'Bf5', 'Nf3', 'e6', 'Nbd2', 'Nf6', 'Be2', 'Be7'],
    why: {
      9: 'White’s queen took its worst square just to babysit b2. Develop the problem bishop OUTSIDE the chain and you’ve already won the opening argument.',
    },
  },
  {
    name: 'White grabs the pawn: 3.dxc5',
    sans: ['d4', 'd5', 'Bf4', 'c5', 'dxc5', 'e6', 'Nf3', 'Bxc5', 'e3', 'Nf6'],
    why: {
      5: 'The pawn cannot be kept: …Bxc5 regains it with free development, and White’s Bf4 now bites on granite.',
    },
  },
  {
    name: '3.dxc5 with 4.b4?, punished by …Qf6!',
    sans: ['d4', 'd5', 'Bf4', 'c5', 'dxc5', 'e6', 'b4', 'Qf6', 'Bxb8', 'Qxa1', 'Bg3', 'Qxa2'],
    why: {
      7: 'Hanging on to the pawn loses by force: …Qf6! forks the f4-bishop and b2/a1. After 5.Bxb8 Qxa1 6.Bg3 Qxa2 you’ve won a rook for a bishop.',
    },
  },
  {
    name: 'The 3.e4 gambit bluff',
    sans: ['d4', 'd5', 'Bf4', 'c5', 'e4', 'dxe4', 'd5', 'Nf6', 'Nc3', 'g6'],
    why: {
      5: 'Just take: 3.e4 is a bluff with no follow-up worth a pawn.',
      9: 'Fianchetto and castle fast: the g7-bishop rakes at c3/b2, the d5 wedge stays weak, and you keep the extra pawn.',
    },
  },
];

const ANTI_CARO: TheoryLine[] = [
  {
    name: 'Two Knights main: 3…Bg4 4.h3 Bxf3, Fischer’s setup',
    sans: ['e4', 'c6', 'Nc3', 'd5', 'Nf3', 'Bg4', 'h3', 'Bxf3', 'Qxf3', 'e6', 'd3', 'Nf6', 'g3', 'Bb4', 'Bd2', 'd4', 'Nb1', 'Bxd2+', 'Nxd2', 'e5', 'Bg2', 'c5', 'O-O', 'Nc6'],
    why: {
      2: 'Vienna blood: knights first. This ducks the Advance and Exchange theory he’s booked on. There is no …Bf5 system to lean on here.',
      6: 'Put the question immediately. Taking concedes the bishop pair; retreating to h5 walks into exd5 and g4 (see the punish line).',
      8: 'The concession you wanted: two bishops against a structure that never troubles you. Fischer ground out wins from exactly here.',
      12: 'The fianchetto is the point: Bg2 leans on d5/e4 for the whole game and your king is airtight.',
      16: 'Backwards to go forwards: via d2 the knight reroutes to c4/b3, and YOUR bishops decide when the position opens (c3 or f4 breaks).',
    },
  },
  {
    name: '3…dxe4 4.Nxe4: the Qe2 tempo (and a mate trap)',
    sans: ['e4', 'c6', 'Nc3', 'd5', 'Nf3', 'dxe4', 'Nxe4', 'Nf6', 'Qe2', 'Nxe4', 'Qxe4', 'Nd7', 'd4', 'Nf6', 'Qe2'],
    why: {
      8: 'Develops with a threat: the natural 5…Nbd7?? loses to 6.Nd6# on the spot. Anything else and you’re simply a tempo up.',
      10: 'A clean lead in development: next d4, Bc4/Bd3, O-O and long-term pressure against the c6 pawn.',
    },
  },
  {
    name: '3…Nf6 4.e5: the space clamp',
    sans: ['e4', 'c6', 'Nc3', 'd5', 'Nf3', 'Nf6', 'e5', 'Ne4', 'Ne2'],
    why: {
      6: 'Gain space with tempo: the knight has exactly one active square, and you question it next move.',
      8: 'Sidestep the trade: d3 comes next, the knight goes home, and the e5 wedge cramps Black for the rest of the game.',
    },
  },
  {
    name: '3…Bg4 4.h3 Bh5?!: the punish line',
    sans: ['e4', 'c6', 'Nc3', 'd5', 'Nf3', 'Bg4', 'h3', 'Bh5', 'exd5', 'cxd5', 'Bb5+', 'Nc6', 'g4', 'Bg6', 'Ne5', 'Rc8', 'd4', 'e6', 'Qe2'],
    why: {
      8: 'The point of h3 with the bishop on h5: exd5 and Bb5+ come with tempo, and c6 and g6 both turn into targets.',
      14: 'Pile on the pinned c6 knight: Nxg6 wrecks the pawns whenever you like, and h4-h5 traps the bishop.',
      18: 'Qe2 piles up: the c6-knight is pinned, Nxg6 and even Nxd5! tactics hang in the air. Black’s opening has already failed.',
    },
  },
];

const SYSTEMS: SystemDef[] = [
  {
    id: 'london',
    label: 'London System',
    title: 'vs the London System (you as Black)',
    userColor: 'black',
    coachColor: 'white',
    plan: 'The plan: immediate …c5 and …Qb6 against the loose b2 pawn. White must burn a move defending it; after Qb3 c4! and the queen trade you get the open a-file and a free …b5-b4 queenside attack. The London’s slow kingside ideas never get going without queens.',
    gamesWhere: "g.color = 'black' AND g.opening_name LIKE '%London%'",
    lines: ANTI_LONDON,
    sparLines: [

      ['d4', 'd5', 'Bf4', 'c5', 'e3', 'Nc6', 'c3', 'Qb6', 'Qb3', 'c4', 'Qxb6', 'axb6', 'Nd2', 'b5', 'Ngf3', 'b4', 'Be2', 'e6', 'O-O'],
      ['d4', 'd5', 'Bf4', 'c5', 'e3', 'Nc6', 'c3', 'cxd4', 'exd4', 'Nf6', 'Nd2', 'Bf5', 'Ngf3', 'e6', 'Qb3'],
      ['d4', 'd5', 'Bf4', 'Nf6', 'e3', 'e6', 'Nf3', 'Bd6', 'Bg3', 'O-O', 'Bd3', 'c5', 'c3', 'Nc6', 'Nbd2'],
      ['d4', 'd5', 'Bf4', 'Nf6', 'e3', 'c5', 'c3', 'Nc6', 'Nd2', 'e6', 'Ngf3', 'Bd6', 'Bg3', 'O-O', 'Bd3'],
      ['d4', 'd5', 'Bf4', 'Bf5', 'e3', 'e6', 'Nf3', 'Nf6', 'Bd3', 'Bxd3', 'Qxd3', 'c6', 'Nbd2'],
      ['d4', 'Nf6', 'Bf4', 'd5', 'e3', 'c5', 'c3', 'Nc6', 'Nd2', 'Qb6', 'Qb3', 'c4', 'Qxb6', 'axb6', 'Ngf3'],
      ['d4', 'Nf6', 'Bf4', 'g6', 'e3', 'Bg7', 'Nf3', 'O-O', 'Be2', 'd6', 'h3', 'Nbd7', 'O-O'],
      ['d4', 'Nf6', 'Bf4', 'e6', 'e3', 'd5', 'Nf3', 'Bd6', 'Bg3', 'O-O', 'Bd3', 'c5', 'c3'],
    ],
  },
  {
    id: 'caro',
    label: 'Caro-Kann Defense',
    title: 'vs the Caro-Kann (you as White)',
    userColor: 'white',
    coachColor: 'black',
    plan: 'The plan: the Two Knights (2.Nc3 + 3.Nf3): Vienna-style development that skips the Exchange/Advance theory you’ve been losing in. Main line: meet …Bg4 with h3, take the bishop pair with Qxf3, then Fischer’s d3/g3/Bg2 setup and grind. …dxe4 is met by Qe2 (with a mate trap) and …Bh5 gets punished outright.',
    gamesWhere: "g.color = 'white' AND ((g.eco >= 'B10' AND g.eco <= 'B19') OR g.opening_name LIKE 'Caro Kann%')",
    lines: ANTI_CARO,
    sparLines: [

      ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'Bd3', 'Nc6', 'c3', 'Nf6', 'Bf4', 'Bg4', 'Qb3', 'Qd7', 'Nd2', 'e6', 'Ngf3', 'Bd6', 'Bxd6', 'Qxd6'],
      ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nf3', 'e6', 'Be2', 'c5', 'O-O', 'Nc6', 'c3', 'Nge7', 'a3', 'cxd4'],
      ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nc3', 'e6', 'g4', 'Bg6', 'Nge2', 'c5', 'h4', 'h6'],
      ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6', 'h4', 'h6', 'Nf3', 'Nd7', 'h5', 'Bh7', 'Bd3', 'Bxd3', 'Qxd3', 'e6'],
      ['e4', 'c6', 'd4', 'd5', 'Nd2', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6'],

      ['e4', 'c6', 'Nc3', 'd5', 'Nf3', 'Bg4', 'h3', 'Bxf3', 'Qxf3', 'e6', 'd3', 'Nf6', 'g3', 'Bb4', 'Bd2', 'd4', 'Nb1', 'Bxd2+', 'Nxd2', 'e5', 'Bg2', 'c5', 'O-O', 'Nc6'],
      ['e4', 'c6', 'Nc3', 'd5', 'exd5', 'cxd5', 'd4', 'Nf6', 'Nf3', 'Nc6', 'Bf4', 'Bg4'],
    ],
  },
];

interface KeyPosition {
  ref: string;
  fen: string;
  ply: number;
  san: string;
  uci: string;
  why: string;
  line: string[];
  reply: { uci: string; san: string } | null;
  lineName: string;
}

interface BuiltLine { name: string; sans: string[]; notes: { ply: number; san: string; why: string }[] }

function buildSystem(sys: SystemDef): { cards: KeyPosition[]; lines: BuiltLine[] } {
  const cards = new Map<string, KeyPosition>();
  const lines: BuiltLine[] = [];
  const hisChar = sys.userColor === 'white' ? 'w' : 'b';
  for (const line of sys.lines) {
    const chess = new Chess();
    const played: string[] = [];
    const notes: BuiltLine['notes'] = [];
    for (let i = 0; i < line.sans.length; i++) {
      const before = chess.fen();
      const m = chess.move(line.sans[i]);
      const why = line.why[i];
      if (why !== undefined) {
        if (before.split(' ')[1] !== hisChar) throw new Error(`nemesis: note on opponent ply ${i} of "${line.name}"`);
        notes.push({ ply: i, san: m.san, why });
        const key = posKey(before);
        if (!cards.has(key)) {
          let reply: KeyPosition['reply'] = null;
          if (line.sans[i + 1]) {
            const peek = new Chess(chess.fen());
            const r = peek.move(line.sans[i + 1]);
            reply = { uci: r.from + r.to + (r.promotion ?? ''), san: r.san };
          }
          cards.set(key, {
            ref: `nemesis|${sys.id}|${key}`,
            fen: before,
            ply: i,
            san: m.san,
            uci: m.from + m.to + (m.promotion ?? ''),
            why,
            line: played.slice(),
            reply,
            lineName: line.name,
          });
        }
      }
      played.push(m.san);
    }
    lines.push({ name: line.name, sans: played, notes });
  }
  return { cards: [...cards.values()], lines };
}

const BUILT = new Map(SYSTEMS.map((s) => [s.id, buildSystem(s)]));

const findSystem = (id: unknown): SystemDef | undefined => SYSTEMS.find((s) => s.id === id);

const SEVERITY_WEIGHT: Record<string, number> = { blunder: 3, mistake: 2, inaccuracy: 1 };

function uciToSan(fen: string, uci: string): string {
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined }).san;
  } catch { return uci; }
}

const clampedMean = (sum: number, n: number) => Math.round(sum / n);

function troubleSpots(sys: SystemDef) {
  const rows = db.prepare(
    `SELECT m.ply, m.severity, m.eval_before, m.eval_after, m.fen, m.move_played, m.best_move, g.opening_name, g.user_rating
     FROM rated_mistakes m JOIN games g ON g.id = m.game_id
     WHERE ${sys.gamesWhere} AND g.time_class IN ${TIME_CLASSES}`,
  ).all() as { ply: number; severity: string; eval_before: number | null; eval_after: number | null; fen: string; move_played: string; best_move: string; opening_name: string | null; user_rating: number | null }[];

  type Row = typeof rows[number] & { cost: MoveCost };
  interface Spot { opening: string; bucket: number; count: number; blunders: number; esSum: number; clampedCpSum: number; score: number; exemplar: Row }
  const groups = new Map<string, Spot>();
  for (const raw of rows) {
    const r: Row = { ...raw, cost: moveCost(raw.eval_before ?? 0, raw.eval_after ?? 0, raw.user_rating) };
    const opening = (r.opening_name ?? 'Unknown').replace(/^Queens Pawn Opening /, '');
    const bucket = Math.floor((r.ply - 1) / 4);
    const key = `${opening}|${bucket}`;
    const w = SEVERITY_WEIGHT[r.severity] ?? 1;
    let g = groups.get(key);
    if (!g) { g = { opening, bucket, count: 0, blunders: 0, esSum: 0, clampedCpSum: 0, score: 0, exemplar: r }; groups.set(key, g); }
    g.count++;
    g.blunders += r.severity === 'blunder' ? 1 : 0;
    g.esSum += r.cost.es;
    g.clampedCpSum += r.cost.cp;
    g.score += w;
    if (r.cost.es > g.exemplar.cost.es) g.exemplar = r;
  }
  return [...groups.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((g) => ({
      opening: g.opening,
      moveFrom: g.bucket * 2 + 1,
      moveTo: g.bucket * 2 + 2,
      count: g.count,
      blunders: g.blunders,
      avgEsLoss: Math.round((1000 * g.esSum) / g.count) / 10,
      avgCpLoss: clampedMean(g.clampedCpSum, g.count),
      example: {
        fen: g.exemplar.fen,
        ply: g.exemplar.ply,
        played: uciToSan(g.exemplar.fen, g.exemplar.move_played),
        best: uciToSan(g.exemplar.fen, g.exemplar.best_move),
        severity: g.exemplar.severity,
        esLoss: Math.round(1000 * g.exemplar.cost.es) / 10,
        cpLoss: Math.round(g.exemplar.cost.cp),
        allowedMate: g.exemplar.cost.kind === 'allowedMate',
      },
    }));
}

function firstDrops(sys: SystemDef) {
  const cond = sys.userColor === 'white' ? 'e.cp < -100' : 'e.cp > 100';
  const rows = db.prepare(
    `SELECT MIN(e.ply) p FROM evals e
     WHERE e.game_id IN (SELECT g.id FROM rated_games g WHERE ${sys.gamesWhere} AND g.time_class IN ${TIME_CLASSES} AND g.analyzed = 1)
       AND ${cond}
     GROUP BY e.game_id ORDER BY p`,
  ).all() as { p: number }[];
  const moves = rows.map((r) => Math.max(1, Math.ceil((r.p - 1) / 2)));
  const median = moves.length ? moves[Math.floor(moves.length / 2)] : null;
  const bucket = (lo: number, hi: number) => moves.filter((m) => m >= lo && m <= hi).length;
  return {
    dropped: moves.length,
    medianDropMove: median,
    byMove: [
      { label: 'by move 8', n: bucket(1, 8) },
      { label: 'moves 9 to 16', n: bucket(9, 16) },
      { label: 'moves 17 to 24', n: bucket(17, 24) },
      { label: 'move 25+', n: bucket(25, 999) },
    ],
  };
}

function enrolledCount(sysId: string): number {
  return (db.prepare("SELECT COUNT(*) n FROM srs_cards WHERE kind = 'opening' AND ref LIKE ?")
    .get(`nemesis|${sysId}|%`) as { n: number }).n;
}

function armedSystem(): string | null {
  const raw = getMeta(SPAR_META_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw)?.system ?? null; } catch { return null; }
}

router.get('/status', (_req, res) => res.json({ module: 'nemesis', ready: true, systems: SYSTEMS.map((s) => s.id) }));

router.get('/report', (_req, res) => {
  const armed = armedSystem();
  const systems = SYSTEMS.map((sys) => {
    const rec = db.prepare(
      `SELECT COUNT(*) n, COALESCE(SUM(g.result='win'),0) w, COALESCE(SUM(g.result='loss'),0) l, COALESCE(SUM(g.result='draw'),0) d,
              COALESCE(SUM(g.analyzed),0) analyzed, AVG(CASE WHEN g.analyzed = 1 THEN g.accuracy END) acc
       FROM rated_games g WHERE ${sys.gamesWhere} AND g.time_class IN ${TIME_CLASSES}`,
    ).get() as { n: number; w: number; l: number; d: number; analyzed: number; acc: number | null };
    const built = BUILT.get(sys.id)!;
    return {
      id: sys.id,
      label: sys.label,
      title: sys.title,
      userColor: sys.userColor,
      plan: sys.plan,
      record: {
        n: rec.n, w: rec.w, l: rec.l, d: rec.d,
        scorePct: rec.n ? Math.round(((rec.w + 0.5 * rec.d) / rec.n) * 1000) / 10 : 0,
      },
      analyzed: rec.analyzed,
      avgAccuracy: rec.acc == null ? null : Math.round(rec.acc * 10) / 10,
      firstDrops: firstDrops(sys),
      troubleSpots: troubleSpots(sys),
      lines: built.lines,
      keyPositions: built.cards.length,
      enrolled: enrolledCount(sys.id),
      sparArmed: armed === sys.id,
    };
  });
  res.json({ systems, armed });
});

router.post('/enroll', (req, res) => {
  const sys = findSystem(req.body?.system);
  if (!sys) return res.status(400).json({ error: `unknown system: ${req.body?.system}` });
  const cards = BUILT.get(sys.id)!.cards;
  const before = enrolledCount(sys.id);
  for (const c of cards) {
    addCard('opening', c.ref, c.fen, {
      color: sys.userColor, uci: c.uci, san: c.san, line: c.line,
      reply: c.reply, opening: `Nemesis: ${sys.label}`, why: c.why,
    });
  }
  const after = enrolledCount(sys.id);
  res.json({ ok: true, system: sys.id, added: after - before, enrolled: after, total: cards.length });
});

router.post('/spar', (req, res) => {
  const id = req.body?.system;
  if (id === 'none' || id === null) {
    setMeta(SPAR_META_KEY, '');
    return res.json({ ok: true, armed: null });
  }
  const sys = findSystem(id);
  if (!sys) return res.status(400).json({ error: `unknown system: ${id}` });
  setMeta(SPAR_META_KEY, JSON.stringify({
    system: sys.id, coachColor: sys.coachColor, lines: sys.sparLines, armedAt: Date.now(),
  }));
  res.json({ ok: true, armed: sys.id, coachColor: sys.coachColor, userColor: sys.userColor });
});

export default router;
