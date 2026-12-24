import { MAX_VOICE_ELO, MIN_VOICE_ELO } from './voiceMoves';

export const INITIAL_BLINDFOLD_RATING = 1200;
export type BlindfoldScore = 0 | 0.5 | 1;

export function updateBlindfoldRating(rating: number, opponent: number, score: BlindfoldScore, ratedGames: number) {
  const expected = 1 / (1 + 10 ** ((opponent - rating) / 400));
  const k = ratedGames < 10 ? 40 : 24;
  return Math.min(MAX_VOICE_ELO, Math.max(MIN_VOICE_ELO, Math.round(rating + k * (score - expected))));
}
