import { createHash } from 'node:crypto';
import bank from './classic-bank.json';

interface Setup {
  moves: readonly string[];
  reached: string;
}

interface Position {
  id: string;
  fen: string;
  desc: string;
  setup?: Setup;
}

interface Technique {
  id: string;
  name: string;
  desc: string;
  goal: 'win' | 'draw';
  theme: 'rookEndgame' | 'pawnEndgame';
  positions: readonly Position[];
}

const TECHNIQUES: readonly Technique[] = [
  {
    id: 'lucena', name: 'Lucena position', desc: 'Reach Lucena, build the bridge, and promote.',
    goal: 'win', theme: 'rookEndgame',
    positions: [
      { id: 'cutoff', fen: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1',
        desc: 'Find the check that cuts off the defending king.',
        setup: { moves: ['c1d1'], reached: 'King cut off.' } },
      { id: 'pawn-to-seventh', fen: '5K2/1k6/r4P2/8/8/8/8/3R4 w - - 0 1',
        desc: 'Advance into Lucena with the king already on the promotion square.',
        setup: { moves: ['f6f7'], reached: 'Lucena reached.' } },
      { id: 'king-to-eighth', fen: '8/2PK1k2/8/8/8/8/r7/4R3 w - - 0 1',
        desc: 'Get the king onto the promotion square while your rook keeps the defender cut off.',
        setup: { moves: ['d7c8'], reached: 'Lucena reached.' } },
      { id: 'bridge-b', fen: '1K6/1P2k3/8/8/8/8/r7/3R4 w - - 2 2',
        desc: 'The defending king has been cut off. Prepare to shield your king from rook checks.' },
      { id: 'bridge-g', fen: '6K1/3k2P1/8/8/8/4R3/r7/8 w - - 0 1',
        desc: 'Win with the pawn on a knight file and the rook already lifted.' },
      { id: 'block-check', fen: '8/1P2k3/8/1K6/3R4/8/8/1r6 w - - 12 7',
        desc: 'Your king is being checked. Use the bridge to get out of check and promote.' },
    ],
  },
  {
    id: 'philidor', name: 'Philidor defence', desc: 'Set up the third-rank defence and hold the draw.',
    goal: 'draw', theme: 'rookEndgame',
    positions: [
      { id: 'third-rank-g', fen: '6k1/R7/6K1/8/6P1/8/8/1r6 b - - 6 50',
        desc: 'The attacking king has advanced. Use the third rank to force it back.',
        setup: { moves: ['b1b6'], reached: 'You found the third-rank check that holds the draw.' } },
      { id: 'third-rank-d', fen: '3k4/R7/8/2KP3r/8/8/8/8 b - - 0 1',
        desc: 'Get your rook onto its third rank before the attacking king advances.',
        setup: { moves: ['h5h6'], reached: 'Philidor defence set up.' } },
      { id: 'third-rank-f', fen: '5k2/7R/8/5PK1/r7/8/8/8 b - - 0 1',
        desc: 'Your king covers the promotion square. Complete the Philidor setup with your rook.',
        setup: { moves: ['a4a6'], reached: 'Philidor defence set up.' } },
      { id: 'barrier', fen: '4k3/R7/7r/3KP3/8/8/8/8 b - - 0 1',
        desc: 'The third-rank defence is in place. Judge when you can leave the rank.' },
      { id: 'switch-to-checks', fen: '4k3/R7/4P1r1/3K4/8/8/8/8 b - - 0 2',
        desc: 'The pawn has advanced into your third rank. Activate the rook from behind.' },
      { id: 'check-from-behind', fen: '2k5/R7/1KP5/8/8/8/8/6r1 b - - 0 1',
        desc: 'The pawn has advanced and your rook is behind it. Find the only move that holds.' },
    ],
  },
  {
    id: 'rook-v-pawn', name: 'Rook vs pawn', desc: 'Stop the passed pawn and convert with the rook.',
    goal: 'win', theme: 'rookEndgame',
    positions: [
      { id: 'start-behind', fen: '8/8/8/R7/8/4k3/4p1K1/8 w - - 0 1',
        desc: 'Get behind the passed pawn with check before it can promote.',
        setup: { moves: ['a5e5'], reached: 'Rook behind the pawn with check.' } },
      { id: 'get-in-front', fen: '8/8/8/8/8/5k2/3K1p2/R7 w - - 0 1',
        desc: 'Put the rook directly on the promotion square to stop the pawn.',
        setup: { moves: ['a1f1'], reached: 'Promotion blocked.' } },
      { id: 'king-approach', fen: '8/8/8/8/1k6/1p2K3/7R/8 w - - 0 1',
        desc: 'Bring your king one file closer to help stop the supported pawn.',
        setup: { moves: ['e3d4', 'e3d3', 'e3d2'], reached: 'Your king is in range and the win holds.' } },
      { id: 'king-blockade', fen: '8/8/8/8/8/1k6/1p6/1K5R w - - 0 1',
        desc: 'Your king already blocks the pawn. Use the rook to break the blockade.' },
      { id: 'rook-blockade', fen: '8/8/8/8/8/5k2/3K1p2/5R2 w - - 0 1',
        desc: 'The rook is already in front of the pawn. Win it with help from the king.' },
      { id: 'promotion-threat', fen: '8/8/7R/8/8/2k1K3/2p5/8 w - - 0 1',
        desc: 'The pawn is one step from promotion. Find a rook move that stops it.' },
    ],
  },
  {
    id: 'opposition', name: 'King & pawn: opposition', desc: 'Take the opposition or use it to reach a key square.',
    goal: 'win', theme: 'pawnEndgame',
    positions: [
      { id: 'take-d-file', fen: '8/8/3k4/8/2K5/2P5/8/8 w - - 0 1',
        desc: 'Take the direct opposition before you advance the pawn.',
        setup: { moves: ['c4d4'], reached: 'Opposition taken.' } },
      { id: 'take-sideways', fen: '8/6k1/8/5K2/5P2/8/8/8 w - - 0 1',
        desc: 'Line the kings up with one square between them and make the defender move.',
        setup: { moves: ['f5g5'], reached: 'Opposition taken.' } },
      { id: 'take-near-promotion', fen: '1k6/8/8/1K6/1P6/8/8/8 w - - 0 1',
        desc: 'Step into direct opposition one rank closer to promotion.',
        setup: { moves: ['b5b6'], reached: 'Opposition taken.' } },
      { id: 'outflank', fen: '4k3/8/4K3/4P3/8/8/8/8 w - - 0 1',
        desc: 'Your king is already on a key square. Outflank the defender.' },
      { id: 'low-pawn', fen: '8/2k5/8/1K6/8/8/1P6/8 w - - 0 1',
        desc: 'Your pawn is well behind. Use the kings to secure a route before pushing.' },
      { id: 'diagonal', fen: '8/5k2/8/3K4/8/3P4/8/8 w - - 0 1',
        desc: 'Use the diagonal relationship between the kings to get in front of your pawn.' },
    ],
  },
  {
    id: 'shouldering', name: 'King & pawn: shouldering', desc: 'Use your king to keep the defender away from the pawn.',
    goal: 'win', theme: 'pawnEndgame',
    positions: [
      { id: 'rook-pawn-low', fen: '8/8/8/8/8/P2k4/K7/8 w - - 0 1',
        desc: 'Step between the defender and your rook pawn to keep the promotion route open.',
        setup: { moves: ['a2b3'], reached: 'Defender shouldered away.' } },
      { id: 'rook-pawn-high', fen: '8/8/7K/5k1P/8/8/8/8 w - - 0 1',
        desc: 'Keep the defender out of the corner before pushing your rook pawn.',
        setup: { moves: ['h6g7'], reached: 'The defender is cut off from the corner.' } },
      { id: 'center-pawn', fen: '8/5k2/8/3PK3/8/8/8/8 w - - 0 1',
        desc: 'Move your king forward to keep the defender from taking the pawn.',
        setup: { moves: ['e5d6'], reached: 'Your king is in front to protect the pawn.' } },
      { id: 'screen-in-place', fen: '8/8/4k3/1K6/P7/8/8/8 w - - 0 1',
        desc: 'Your king already stands between the defender and the pawn. Maintain the screen as you advance.' },
      { id: 'escort', fen: '8/8/8/7P/4k1K1/8/8/8 w - - 0 1',
        desc: 'Keep the defending king away as you escort the outside pawn.' },
      { id: 'avoid-stalemate', fen: '3k4/3P4/3K4/8/8/8/8/8 w - - 0 1',
        desc: 'The pawn is almost home. Find a king move that keeps it safe without stalemate.' },
    ],
  },
];

function swapColors(position: Position): Position {
  const [pieces, turn, , , halfmove, fullmove] = position.fen.split(' ');
  const board = pieces.split('/').reverse().join('/').replace(/[a-z]/gi, (p) =>
    p === p.toUpperCase() ? p.toLowerCase() : p.toUpperCase());
  const setup = position.setup && {
    ...position.setup,
    moves: position.setup.moves.map((uci) => uci.replace(/[1-8]/g, (rank) => String(9 - Number(rank)))),
  };
  return { ...position, fen: `${board} ${turn === 'w' ? 'b' : 'w'} - - ${halfmove} ${fullmove}`, setup };
}

const GENERATED_PROMPTS: Record<string, { desc: string; reached?: string }> = {
  'lucena-bridge': { desc: 'Build a bridge to shield your king from rook checks.' },
  'lucena-bridge-ready': { desc: 'The rook is lifted. Find a safe route out for your king and promote.' },
  'lucena-block-check': { desc: 'Your king is being checked. Use the rook to block the check and keep the win.' },
  'lucena-reach-pawn': {
    desc: 'Advance the pawn into Lucena while the defending king is cut off.',
    reached: 'Lucena reached.',
  },
  'lucena-reach-king': {
    desc: 'Move your king onto the promotion square to reach Lucena.',
    reached: 'Lucena reached.',
  },
  'lucena-cut': {
    desc: 'Check the defending king along its file and force it away from the pawn.',
    reached: 'You found the cutoff check and kept the win.',
  },
  'philidor-barrier': { desc: 'The third-rank barrier is in place. Hold the draw.' },
  'philidor-rear': { desc: 'The pawn has advanced and your rook is behind it. Hold with checks.' },
  'philidor-switch': {
    desc: 'The pawn has reached your third rank. Drop the rook back so you can check from behind.',
    reached: 'Your rook is ready to check from behind.',
  },
  'philidor-reach': {
    desc: 'Find a move to your third rank that holds the draw.',
    reached: 'Third-rank defence set up.',
  },
  'rook-threat': { desc: 'Stop the passed pawn and convert the rook ending.' },
  'rook-blockade': { desc: 'Your rook blocks the pawn. Coordinate it with your king to win.' },
  'rook-king-blockade': { desc: 'Your king blocks the pawn. Use your rook to win it.' },
  'rook-reach-behind': {
    desc: 'Get your rook behind the passed pawn while keeping the win.',
    reached: 'Your rook is behind the pawn and the win holds.',
  },
  'rook-reach-front': {
    desc: 'Block the pawn from the front with your rook.',
    reached: 'Promotion blocked.',
  },
  'rook-reach-king': {
    desc: 'Bring your king closer to the promotion square while keeping the win.',
    reached: 'Your king is in range and the win holds.',
  },
  'opposition-outflank': { desc: 'The kings are already in opposition. Find the route that lets your king advance.' },
  'opposition-key-square': { desc: 'Use the relationship between the kings to gain a key square for your pawn.' },
  'opposition-direct': {
    desc: 'Take the direct opposition and keep the win.',
    reached: 'Direct opposition taken.',
  },
  'opposition-diagonal': {
    desc: 'Take the diagonal opposition and keep the win.',
    reached: 'Diagonal opposition taken.',
  },
  'shoulder-escort': { desc: 'Your king already screens the pawn. Keep the defender out as you advance.' },
  'shoulder-reach': {
    desc: 'Use your king to shoulder the defender away from the pawn.',
    reached: 'Defender shouldered away.',
  },
  'shoulder-close-gap': {
    desc: 'Move your king to cut off the defender’s approach to the pawn.',
    reached: 'Your king blocks the defender’s path.',
  },
};

export function classicArrangement(fen: string): string {
  const white = fen.split(' ')[1] === 'w' ? fen : swapColors({ id: '', desc: '', fen }).fen;
  const pieces = white.split(' ')[0];
  const reflected = pieces.split('/').map((row) => [...row].reverse().join('')).join('/');
  return pieces < reflected ? pieces : reflected;
}

const arrangements = new Set(TECHNIQUES.flatMap((t) => t.positions.map((p) => classicArrangement(p.fen))));

function generated(technique: Technique): Position[] {
  const turn = technique.goal === 'draw' ? 'b' : 'w';
  const rows: string[][] = bank[technique.id as keyof typeof bank];
  const positions: Position[] = [];
  for (const [pieces, kind, ...moves] of rows) {
    const fen = `${pieces} ${turn} - - 0 1`;
    const arrangement = classicArrangement(fen);
    if (arrangements.has(arrangement)) continue;
    arrangements.add(arrangement);
    const { desc, reached } = GENERATED_PROMPTS[kind];
    const id = 'bank-' + createHash('sha256').update(fen).digest('hex').slice(0, 16);
    positions.push({ id, fen, desc, setup: reached ? { moves, reached } : undefined });
  }
  return positions;
}

function colorPair(technique: string, position: Position) {
  function variant({ id, ...position }: Position) {
    const side: 'white' | 'black' = position.fen.split(' ')[1] === 'w' ? 'white' : 'black';
    const seed = `${technique}:${id}`;
    return { ...position, id: `${seed}:${side}`, seed, side };
  }
  return [variant(position), variant(swapColors(position))] as const;
}

export const classics = TECHNIQUES.map(({ positions, ...technique }) => {
  const starters = positions.map((p) => colorPair(technique.id, p)).flat();
  const seen = new Set<string>();
  const pairs = [...positions, ...generated({ ...technique, positions })].flatMap((p) => {
    const key = classicArrangement(p.fen);
    if (seen.has(key)) return [];
    seen.add(key);
    return [colorPair(technique.id, p)];
  });
  return { ...technique, starters, pairs, variants: pairs.flat() };
});

const variantsById = new Map(classics.flatMap((c) => [...c.starters, ...c.variants].map((v) => [v.id, v] as const)));

export function classicPosition(ref: unknown) {
  return typeof ref === 'string' ? variantsById.get(ref) : undefined;
}

export function classicSetup(fen: string, ref: unknown): Setup | undefined {
  const variant = classicPosition(ref);
  return variant?.fen === fen ? variant.setup : undefined;
}

export function classicPicker() {
  return classics.map(({ id, name, desc, goal, theme, pairs, starters }) => ({
    id, name, desc, goal, theme, positionCount: pairs.length * 2,
    variants: starters.map(({ setup, ...variant }) => ({ ...variant, hasSetup: !!setup })),
  }));
}

type Classic = (typeof classics)[number];

export function classicOrder(classic: Classic, seed: number) {
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  function shuffle<T>(pool: T[]): T[] {
    for (let end = pool.length - 1; end > 0; end--) {
      const i = Math.floor(random() * (end + 1));
      [pool[i], pool[end]] = [pool[end], pool[i]];
    }
    return pool;
  }
  const setups = shuffle(classic.pairs.filter(([v]) => v.setup));
  const playouts = shuffle(classic.pairs.filter(([v]) => !v.setup));
  const first = seed % 2 ? setups : playouts;
  const second = seed % 2 ? playouts : setups;
  const pairs = Array.from({ length: Math.max(first.length, second.length) }, (_, i) => [
    ...first.slice(i, i + 1), ...second.slice(i, i + 1),
  ]).flat();
  return [
    ...pairs.map((pair, i) => pair[(seed + i) % 2]),
    ...pairs.map((pair, i) => pair[(seed + i + 1) % 2]),
  ];
}
