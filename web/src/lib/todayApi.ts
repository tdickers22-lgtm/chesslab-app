import { api } from './api';
import type { NextAction, SecondaryItem, TodayPayload, WeekLine } from '../../../server/model/today';
import type { PlanMinutes, PlanView } from '../../../server/model/plan';

export type { NextAction, PlanMinutes, PlanView, SecondaryItem, TodayPayload, WeekLine };

export const getToday = (signal?: AbortSignal) => api<TodayPayload>('/today', { signal });

export const setPlan = (minutes: PlanMinutes | null) => api<TodayPayload>('/today/plan', minutes ? { json: { minutes } } : { method: 'DELETE' });

export const FOCUS_REFRESH_MS = 30_000;

export const ANALYSING_POLL_MS = 60_000;

export function pollMs(next: Pick<NextAction, 'kind'> | null | undefined): number | null {
  return next?.kind === 'analysing' ? ANALYSING_POLL_MS : null;
}

export function afterReview(next: Pick<NextAction, 'kind' | 'gameId'> | null | undefined, gameId: string): { label: string; to: string } {
  if (next && next.kind === 'review' && next.gameId && next.gameId !== gameId) {
    return { label: 'Next game to review', to: `/games/${encodeURIComponent(next.gameId)}` };
  }
  return { label: 'Back to Today', to: '/' };
}
