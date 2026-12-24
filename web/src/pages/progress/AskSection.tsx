import { useEffect, useMemo, useState } from 'react';
import CoachChat from '../../components/CoachChat';
import { cachedGet, plain } from '../../lib/progressApi';
import type { ChipContext } from '../../lib/lineChips';

const NO_BOARD: ChipContext = {};

export default function AskSection() {
  const [suggestions, setSuggestions] = useState<string[]>([]);

  useEffect(() => {
    let dead = false;
    cachedGet<{ suggestions: string[] }>('/chat/suggestions')
      .then((d) => { if (!dead) setSuggestions((d.suggestions ?? []).slice(0, 3).map(plain)); })
      .catch(() => {});
    return () => { dead = true; };
  }, []);

  const target = useMemo(() => ({ mode: 'stats' as const }), []);

  return (
    <CoachChat
      target={target}
      chip={NO_BOARD}
      suggestions={suggestions}
      autoPlay={false}
      className="boxed pg-ask"
      intro="Ask about your own chess: where you lose points, your openings, your clock. Answers come from your games and training only."
    />
  );
}
