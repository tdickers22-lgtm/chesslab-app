import type { Glicko } from '../../shared/types';

const SCALE = 173.7178;
const TAU = 0.5;

export function glickoUpdate(player: Glicko, oppRating: number, oppRd: number, score: number): Glicko {
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.rd / SCALE;
  const muJ = (oppRating - 1500) / SCALE;
  const phiJ = Math.min(oppRd, 350) / SCALE;

  const g = 1 / Math.sqrt(1 + (3 * phiJ * phiJ) / (Math.PI * Math.PI));
  const E = 1 / (1 + Math.exp(-g * (mu - muJ)));
  const v = 1 / (g * g * E * (1 - E));
  const delta = v * g * (score - E);

  const a = Math.log(player.vol * player.vol);
  const f = (x: number) => {
    const ex = Math.exp(x);
    const num = ex * (delta * delta - phi * phi - v - ex);
    const den = 2 * (phi * phi + v + ex) * (phi * phi + v + ex);
    return num / den - (x - a) / (TAU * TAU);
  };
  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
  else {
    let k = 1;
    while (f(a - k * TAU) < 0) k++;
    B = a - k * TAU;
  }
  let fA = f(A), fB = f(B);
  for (let i = 0; i < 50 && Math.abs(B - A) > 1e-6; i++) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) { A = B; fA = fB; } else fA = fA / 2;
    B = C; fB = fC;
  }
  const vol = Math.exp(A / 2);

  const phiStar = Math.sqrt(phi * phi + vol * vol);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * g * (score - E);

  return {
    rating: Math.max(100, muNew * SCALE + 1500),
    rd: Math.min(350, Math.max(30, phiNew * SCALE)),
    vol,
    games: player.games + 1,
  };
}

export function expectedScore(playerRating: number, oppRating: number): number {
  return 1 / (1 + Math.pow(10, (oppRating - playerRating) / 400));
}

export function glickoExpectedScore(playerRating: number, oppRating: number, oppRd: number): number {
  const phiJ = Math.min(oppRd, 350) / SCALE;
  const g = 1 / Math.sqrt(1 + (3 * phiJ * phiJ) / (Math.PI * Math.PI));
  return 1 / (1 + Math.exp(-g * ((playerRating - oppRating) / SCALE)));
}

const RD_GROWTH_PER_DAY = 180;

export function inflateRd(rd: number, lastUpdatedMs: number | null | undefined, cap = 350, nowMs = Date.now()): number {
  if (!lastUpdatedMs || lastUpdatedMs <= 0) return rd;
  const idleDays = Math.max(0, (nowMs - lastUpdatedMs) / 86400000);
  return Math.min(cap, Math.sqrt(rd * rd + RD_GROWTH_PER_DAY * idleDays));
}
