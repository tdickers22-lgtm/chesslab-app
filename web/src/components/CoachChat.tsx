import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ask, answerText, getHistory, type AskEvent, type AskHistoryItem, type AskTarget, type EngineCard as Card, type ReviewAnswer,
} from '../lib/reviewApi';
import { fetchReviewStatus, type ReviewStatus } from '../lib/configApi';
import { answerCredit, BACKEND_WORDS, coachErrorText } from '../lib/coachCredit';
import type { NamedMove } from '../../../shared/chess/namedMove';
import type { BoundRun, ChipContext } from '../lib/lineChips';
import { segmentSentence } from '../lib/lineChips';
import { moveName } from '../lib/settings';
import { ChipText } from '../ui/LineChip';
import Spinner from '../ui/Spinner';
import { withoutDepth } from '../lib/reviewRules';
import EngineCard from '../pages/review/EngineCard';
import '../pages/review/review.css';

const TOOL_WORDS: Record<string, string> = {
  game_context: 'Reading the game',
  position: 'Reading the position',
  evaluate: 'Evaluating with Stockfish',
  refute: 'Finding the refutation',
  compare: 'Comparing the moves',
  threats: 'Looking at the threats',
  motifs: 'Naming the tactic',
  tablebase: 'Asking the tablebase',
  master_games: 'Searching master games',
  my_history: 'Reading your history',
  check_answer: 'Checking the draft',
};

interface Turn {
  key: string;
  question: string;

  to?: AskTarget;
  status: 'streaming' | 'done' | 'error' | 'stopped';
  steps: string[];
  card: Card | null;
  answer: ReviewAnswer | null;
  error?: string;
  live: boolean;
}

export interface CoachChatProps {
  target: AskTarget;

  chip: ChipContext;

  suggestions?: string[];
  onPlayLine?: (run: BoundRun) => void;
  onPreviewLine?: (run: BoundRun | null) => void;

  pending?: PendingAsk | null;

  onPendingSent?: (nonce: number) => void;

  active?: boolean;

  intro?: string;

  context?: string | null;

  nameMove?: (question: string) => NamedMove | null;

  autoPlay?: boolean;
  className?: string;
}

export interface PendingAsk { question: string; nonce: number; ply?: number | null }

let turnSeq = 0;

export default function CoachChat({ target, chip, suggestions = [], onPlayLine, onPreviewLine, pending, onPendingSent, active = true, intro, context = null, nameMove, className, autoPlay = true }: CoachChatProps) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [status, setStatus] = useState<ReviewStatus | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const busy = turns.some((t) => t.status === 'streaming');
  const gameId = target.mode === 'game' ? target.gameId : null;

  useEffect(() => {
    let dead = false;
    fetchReviewStatus().then((s) => { if (!dead) setStatus(s); }).catch(() => {});
    return () => { dead = true; };
  }, []);

  useEffect(() => {
    setTurns([]);
    if (!gameId) return;
    let dead = false;
    getHistory(gameId).then((h) => {
      if (dead) return;
      const old: Turn[] = [...h.turns].reverse().filter((t) => t.answer).map((t) => ({
        key: `h${t.id}`, question: t.question, status: 'done', steps: [], card: t.answer?.card ?? null, answer: t.answer, live: false,
      }));
      setTurns((cur) => [...old, ...cur.filter((c) => c.live)]);
    }).catch(() => {});
    return () => { dead = true; };
  }, [gameId]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    const el = listRef.current;
    if (el && active) el.scrollTop = el.scrollHeight;
  }, [turns, active]);

  const send = useCallback((question: string, ply?: number | null, again?: AskTarget): boolean => {
    const q = question.trim();
    if (!q || busy) return false;

    const about = ply !== undefined ? ply : again ? undefined : nameMove?.(q)?.ply;
    const to: AskTarget = again ?? (about !== undefined && target.mode === 'game' ? { mode: 'game', gameId: target.gameId, ply: about } : target);
    const key = `t${++turnSeq}`;
    const history: AskHistoryItem[] = turns.filter((t) => t.answer).slice(-4).map((t) => ({ question: t.question, answer: answerText(t.answer) }));
    setTurns((cur) => [...cur, { key, question: q, to, status: 'streaming', steps: [], card: null, answer: null, live: true }]);
    setText('');
    const ac = new AbortController();
    abortRef.current?.abort();
    abortRef.current = ac;
    const patch = (f: (t: Turn) => Turn) => setTurns((cur) => cur.map((t) => (t.key === key ? f(t) : t)));
    const onEvent = (e: AskEvent) => {
      if (e.type === 'status') patch((t) => ({ ...t, steps: [...t.steps, e.message === 'thinking' ? 'Thinking' : e.message].slice(-6) }));
      else if (e.type === 'tool') {
        const word = TOOL_WORDS[e.tool] ?? e.tool;
        patch((t) => {
          if (e.id === undefined) return { ...t, steps: [...t.steps, word].slice(-6) };
          const done = `${word}${e.ok === false ? ', failed' : e.ms !== undefined ? `, ${(e.ms / 1000).toFixed(1)} s` : ''}`;
          const steps = [...t.steps];
          const at = steps.lastIndexOf(word);
          if (at >= 0) steps[at] = done; else steps.push(done);
          return { ...t, steps: steps.slice(-6) };
        });
      } else if (e.type === 'engine_card') patch((t) => ({ ...t, card: e.card }));
    };
    ask(to, q, history, { signal: ac.signal, onEvent })
      .then((answer) => {
        patch((t) => ({ ...t, status: 'done', answer, card: answer.card ?? t.card }));

        if (autoPlay && answer.showLine && !answer.fallback && onPlayLine) {
          const line = answer.lines.find((l) => l.id === answer.showLine);
          const run = line ? playable(line, chip) : null;
          if (run) onPlayLine(run);
        }
      })
      .catch((err) => {
        if (ac.signal.aborted) return;
        patch((t) => ({ ...t, status: 'error', error: coachErrorText(err) }));
      });
    return true;
  }, [busy, turns, target, chip, onPlayLine, autoPlay, nameMove]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setTurns((cur) => cur.map((t) => (t.status === 'streaming' ? { ...t, status: 'stopped' } : t)));
  }, []);

  const lastPending = useRef<number | null>(null);
  useEffect(() => {
    if (!pending || pending.nonce === lastPending.current) return;
    if (!send(pending.question, pending.ply)) return;
    lastPending.current = pending.nonce;
    onPendingSent?.(pending.nonce);
  }, [pending, send, onPendingSent]);

  const onSubmit = (e: FormEvent) => { e.preventDefault(); send(text); };

  const named = text.trim() ? nameMove?.(text) ?? null : null;
  const contextLine = named ? `Asking about ${moveName(named.text)}` : context;
  const who = status ? BACKEND_WORDS[status.backend] ?? status.backend : null;

  const shownSuggestions = turns.length ? [] : suggestions.slice(0, 3);

  return (
    <div className={`coach-chat ${className ?? ''}`}>
      <div className="cc-list" ref={listRef} aria-live="polite">
        {turns.length === 0 && (
          <p className="cc-intro">
            {intro ?? 'Ask about any move. Answers use Stockfish, the tablebase and your games, and every sentence is checked before you see it.'}
            {who && <span className="cc-who"> Answers come from {who}{status?.model ? ` (${status.model})` : ''}.</span>}
          </p>
        )}
        {turns.map((t) => (
          <div key={t.key} className="cc-turn" data-status={t.status}>
            <p className="cc-q">{t.question}</p>
            {t.status === 'streaming' && (
              <div className="cc-steps">
                <Spinner label={t.steps[t.steps.length - 1] ?? 'Sending'} />
                {t.steps.length > 1 && (
                  <ul>{t.steps.slice(0, -1).map((s, i) => <li key={i}>{s}</li>)}</ul>
                )}
                {t.card && <EngineCard card={t.card} chip={chip} onPlay={onPlayLine} onPreview={onPreviewLine} title="While the Coach thinks" />}
              </div>
            )}
            {t.status === 'error' && <p className="cc-err">{t.error}</p>}
            {t.status === 'stopped' && <p className="cc-note">Stopped.</p>}
            {(t.status === 'error' || t.status === 'stopped') && t.live && (
              <button type="button" className="ghost cc-again" disabled={busy} onClick={() => send(t.question, undefined, t.to)}>Ask again</button>
            )}
            {t.answer && <AnswerView answer={t.answer} chip={chip} onPlay={onPlayLine} onPreview={onPreviewLine} />}
          </div>
        ))}
      </div>
      <form className="cc-input" onSubmit={onSubmit}>
        {contextLine && <p className="cc-context" data-testid="coach-context">{contextLine}</p>}
        {shownSuggestions.length > 0 && (
          <div className="cc-sugg">
            {shownSuggestions.map((s) => (
              <button key={s} type="button" className="cc-chip" disabled={busy} onClick={() => send(s)}>{s}</button>
            ))}
          </div>
        )}
        <div className="cc-row">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={target.mode === 'stats' ? 'Ask about your games' : 'Ask about this position or a move'}
            aria-label="Question for the Coach"
            maxLength={600}
          />
          {busy
            ? <button type="button" className="secondary cc-stop" onClick={stop}>Stop</button>
            : <button type="submit" disabled={!text.trim()}>Ask</button>}
        </div>
      </form>
    </div>
  );
}

function playable(line: { id: string; fromFen: string; sans: string[]; text: string }, chip: ChipContext): BoundRun | null {
  const segs = segmentSentence(line.text, { ...chip, lines: [{ id: line.id, fromFen: line.fromFen, sans: line.sans }] });
  const s = segs.find((x) => x.kind === 'line');
  return s && s.kind === 'line' ? s.run : null;
}

function AnswerView({ answer, chip, onPlay, onPreview }: { answer: ReviewAnswer; chip: ChipContext; onPlay?: (r: BoundRun) => void; onPreview?: (r: BoundRun | null) => void }) {
  const ctx = useMemo<ChipContext>(() => ({ ...chip, lines: answer.lines.map((l) => ({ id: l.id, fromFen: l.fromFen, sans: l.sans })) }), [chip, answer.lines]);
  const f = answer.footer;
  const reasons = f.reasons ?? [];

  const credit = answerCredit(answer);
  return (
    <div className="cc-answer">
      {answer.sentences.map((s, i) => (
        <p key={i} className={`cc-sent ${s.label}`}>
          <ChipText text={withoutDepth(s.text)} ctx={ctx} onPlay={onPlay} onPreview={onPreview} />
          {s.label === 'checked' && <span className="cc-check" title={`Checked: ${s.claims} claim${s.claims === 1 ? '' : 's'} against the board and the engine`} aria-label="checked">✓</span>}
        </p>
      ))}
      {answer.fallback && answer.card && <EngineCard card={answer.card} chip={chip} onPlay={onPlay} onPreview={onPreview} />}
      {answer.error && !answer.fallback && <p className="cc-err">{answer.error.message}</p>}
      {credit.errorNote && <p className="cc-note">{credit.errorNote}</p>}
      {credit.rerouted && <p className="cc-note cc-rerouted">{credit.rerouted}</p>}
      <details className="cc-foot">
        <summary>
          Checked {f.claimsChecked} claim{f.claimsChecked === 1 ? '' : 's'}, {f.sentencesCut} sentence{f.sentencesCut === 1 ? '' : 's'} removed
        </summary>
        <ul>
          {reasons.map((r, i) => <li key={i}>Removed: {r}</li>)}
          {f.sentencesCut > 0 && reasons.length === 0 && <li>Removed sentences made claims the board or the engine could not confirm.</li>}
          {f.repaired && <li>The first draft failed a check and was rewritten once.</li>}
          <li>{credit.footer}</li>
        </ul>
      </details>
    </div>
  );
}
