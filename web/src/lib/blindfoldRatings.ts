import { INITIAL_BLINDFOLD_RATING, updateBlindfoldRating, type BlindfoldScore } from '../../../shared/chess/blindfoldRating';
import { isVoiceElo } from '../../../shared/chess/voiceMoves';

const prefix = 'chesslab-blindfold-result-v1:';
type Result = { id: string; opponent: number; score: BlindfoldScore; finishedAt: number };

export function recordBlindfoldResult(id: string, opponent: number, score: BlindfoldScore) {
  const key = prefix + id;
  if (localStorage.getItem(key) === null) {
    localStorage.setItem(key, JSON.stringify({ id, opponent, score, finishedAt: Date.now() } satisfies Result));
  }
}

export function readBlindfoldRatings() {
  let rating = INITIAL_BLINDFOLD_RATING;
  const changes = new Map<string, { rating: number; delta: number }>();
  const results: Result[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const result = JSON.parse(localStorage.getItem(key) ?? 'null') as Result | null;
        if (result?.id === key.slice(prefix.length) && isVoiceElo(result.opponent) && Number.isFinite(result.finishedAt)
          && (result.score === 0 || result.score === 0.5 || result.score === 1)) results.push(result);
      } catch {  }
    }
  } catch {  }
  results.sort((a, b) => a.finishedAt - b.finishedAt || a.id.localeCompare(b.id));
  results.forEach((result, index) => {
    const next = updateBlindfoldRating(rating, result.opponent, result.score, index);
    changes.set(result.id, { rating: next, delta: next - rating });
    rating = next;
  });
  return { rating, changes };
}

export function blindfoldRatingText(change: { rating: number; delta: number }) {
  const { rating, delta } = change;
  return `Blindfold rating ${rating} (${delta > 0 ? '+' : ''}${delta})`;
}
