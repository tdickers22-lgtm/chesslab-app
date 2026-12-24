import { db, getMeta, setMeta } from '../db/index';

export const PIECE_BASE = 6;
export const DEPTH_BASE = 1;
const LOGISTIC_S = 173.7178;

export interface BlindTax { wP: number; wD: number; fitAttempts: number; }
export interface TaxRow { success: number; r: number; pc: number; sp: number; elo: number }
const PRIOR: BlindTax = { wP: 35, wD: 70, fitAttempts: 0 };

const PRIOR_SIGMA = 30;

export function fitTaxWeights(rows: TaxRow[], start: { wP: number; wD: number } = PRIOR): { wP: number; wD: number } {
  let { wP, wD } = start;
  const tau2 = PRIOR_SIGMA * PRIOR_SIGMA;
  for (let iter = 0; iter < 50; iter++) {

    let gP = (PRIOR.wP - wP) / tau2;
    let gD = (PRIOR.wD - wD) / tau2;
    let hPP = -1 / tau2, hPD = 0, hDD = -1 / tau2;
    for (const a of rows) {
      const dp = a.pc - PIECE_BASE;
      const dd = a.sp - DEPTH_BASE;
      const eff = a.r + wP * dp + wD * dd;
      const p = 1 / (1 + Math.exp(-(a.elo - eff) / LOGISTIC_S));
      const err = a.success - p;

      gP -= (err * dp) / LOGISTIC_S;
      gD -= (err * dd) / LOGISTIC_S;
      const q = (p * (1 - p)) / (LOGISTIC_S * LOGISTIC_S);
      hPP -= q * dp * dp;
      hPD -= q * dp * dd;
      hDD -= q * dd * dd;
    }

    const det = hPP * hDD - hPD * hPD;
    const stepP = -(hDD * gP - hPD * gD) / det;
    const stepD = -(hPP * gD - hPD * gP) / det;
    wP = Math.min(150, Math.max(0, wP + stepP));
    wD = Math.min(300, Math.max(0, wD + stepD));
    if (Math.abs(stepP) < 1e-6 && Math.abs(stepD) < 1e-6) break;
  }
  return { wP, wD };
}

export function getBlindTax(): BlindTax {
  const raw = getMeta('blind_tax');
  return raw ? JSON.parse(raw) : { ...PRIOR };
}

export function effectiveRating(rating: number, pieceCount: number, solvePlies: number, tax = getBlindTax()): number {
  return rating + tax.wP * (pieceCount - PIECE_BASE) + tax.wD * (solvePlies - DEPTH_BASE);
}

export const diagramRating = (rating: number, ahead: number, tax = getBlindTax()): number => rating + (tax.wD * ahead) / 2;

export function refitBlindTax(): BlindTax {

  const restart = Number((JSON.parse(getMeta('blind_before') ?? '{}') as { ts?: number }).ts) || 0;
  const rows = db.prepare(`
    SELECT CASE WHEN success = 1 AND peek = 1 THEN 0.5 ELSE success END AS success, puzzle_rating AS r, piece_count AS pc, solve_plies AS sp, rating_before AS elo
    FROM attempts WHERE track = 'blind' AND piece_count IS NOT NULL AND rating_before IS NOT NULL AND ts > ?
    ORDER BY ts DESC LIMIT 600
  `).all(restart) as TaxRow[];

  const tax = getBlindTax();
  if (rows.length < 20) return tax;

  const { wP, wD } = fitTaxWeights(rows, tax);
  const fitted = { wP, wD, fitAttempts: rows.length };
  setMeta('blind_tax', JSON.stringify(fitted));
  return fitted;
}

export function blindCaps(blindElo: number): { maxPieces: number; maxPlies: number } {
  const maxPieces = Math.max(4, Math.min(32, Math.floor(3 + (blindElo - 300) / 90)));
  const maxPlies = Math.max(1, Math.min(6, Math.floor(1 + (blindElo - 500) / 250)));
  return { maxPieces, maxPlies };
}
