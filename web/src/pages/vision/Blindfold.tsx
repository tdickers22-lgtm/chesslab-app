import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Board from '../../components/Board';
import Shell, { lookingAt } from './Shell';
import SquareBoard from './SquareBoard';
import { PiecePalette } from './Shell';
import { moveName } from '../../lib/settings';
import { Button } from '../../ui/Button';
import { Field, Switch } from '../../ui/Controls';
import { Verdict } from '../../ui/Verdict';
import {
  BOOK, buildSequenceFromBook, buildSequenceFromPuzzle, delay, fetchPosition,
  makeQuestion, numberedSans, playBad, playGood, speak, speechAvailable,
  spokenSan, stopSpeaking,
} from './common';
import type { DrillProps, Question, SBPiece, Sequence } from './common';

const VOICE_KEY = 'vision_blind_voice';
type Phase = 'loading' | 'study' | 'listen' | 'question' | 'reveal' | 'error';

const pliesFor = (level: number) => (level <= 5 ? [2, 4, 6, 8, 10][level - 1] : [4, 6, 8, 10, 12][Math.min(4, level - 6)]);

export default function Blindfold({ state, maxLevel, report, moved, onBack }: DrillProps) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [seq, setSeq] = useState<Sequence | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [given, setGiven] = useState<string | SBPiece | null | undefined>(undefined);
  const [correct, setCorrect] = useState(false);
  const [spoke, setSpoke] = useState(0);
  const [flashText, setFlashText] = useState('');
  const [err, setErr] = useState('');
  const [voiceMode, setVoiceMode] = useState<boolean>(() => {
    const saved = localStorage.getItem(VOICE_KEY);
    return saved !== null ? saved === '1' : speechAvailable();
  });
  const abortRef = useRef(0);

  const retryRef = useRef(false);
  const levelRef = useRef(state.level);
  levelRef.current = state.level;

  const atRef = useRef(state.level);

  useEffect(() => () => { abortRef.current += 1; stopSpeaking(); }, []);

  const prepare = useCallback(async (level: number) => {
    abortRef.current += 1;
    stopSpeaking();
    retryRef.current = false;
    setPhase('loading');
    setQuestion(null);
    setGiven(undefined);
    setSpoke(0);
    setFlashText('');
    const n = pliesFor(level);
    atRef.current = level;
    try {
      if (level <= 5) {
        setSeq(buildSequenceFromBook(BOOK[Math.floor(Math.random() * BOOK.length)], n));
      } else {
        const pos = await fetchPosition(16, 30);
        setSeq(buildSequenceFromPuzzle(pos, n));
      }
      setPhase('study');
    } catch (e) {
      setErr(String(e));
      setPhase('error');
    }
  }, []);

  useEffect(() => { void prepare(state.level); }, [prepare]);

  const listen = useCallback(async (s: Sequence) => {
    const id = ++abortRef.current;
    setPhase('listen');
    setSpoke(0);
    for (let i = 0; i < s.moves.length; i++) {
      if (abortRef.current !== id) return;
      const m = s.moves[i];
      const who = m.color === 'w' ? 'White' : 'Black';
      if (voiceMode && speechAvailable()) {
        await speak(`${who}: ${spokenSan(m.san)}`, 1);
      } else {
        setFlashText(`${who}: ${m.san}`);
        await delay(1100);
        setFlashText('');
        await delay(180);
      }
      if (abortRef.current !== id) return;
      setSpoke(i + 1);
      if (voiceMode) await delay(320);
    }
    if (abortRef.current !== id) return;
    await delay(450);
    if (abortRef.current !== id) return;
    setQuestion(makeQuestion(s));
    setPhase('question');
  }, [voiceMode]);

  const settle = useCallback((ok: boolean, answerGiven: string | SBPiece | null) => {
    setGiven(answerGiven);
    setCorrect(ok);
    setPhase('reveal');
    if (ok) playGood(); else playBad();
    if (!retryRef.current) void report(ok, { score: ok && seq ? seq.moves.length : undefined, level: atRef.current });
  }, [report, seq]);

  const answerWhere = (sq: string) => {
    if (phase !== 'question' || !question || question.kind !== 'where') return;
    settle(sq === question.answer, sq);
  };
  const answerWhat = (p: SBPiece | null) => {
    if (phase !== 'question' || !question || question.kind !== 'what') return;
    const a = question.answer;
    settle(p === null ? a === null : a !== null && a.role === p.role && a.color === p.color, p);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (lookingAt() || (e.key !== ' ' && e.key !== 'Enter')) return;
      e.preventDefault();
      if (phase === 'study' && seq) void listen(seq);
      else if (phase === 'reveal') void prepare(levelRef.current);
      else if (phase === 'error') void prepare(levelRef.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, seq, listen, prepare]);

  const n = seq?.moves.length ?? 0;
  const isBook = state.level <= 5;

  const revealShapes = useMemo(() => {
    if (!question || phase !== 'reveal') return undefined;
    if (question.kind === 'where') {
      const shapes = [{ orig: question.answer, brush: 'green' }];
      if (!correct && typeof given === 'string') shapes.push({ orig: given, brush: 'red' });
      return shapes;
    }
    return [{ orig: question.square, brush: correct ? 'green' : 'red' }];
  }, [question, phase, correct, given]);

  const describe = (p: SBPiece | null | undefined) => (p && typeof p === 'object' ? `${p.color} ${p.role}` : 'nothing');

  const again = () => void prepare(levelRef.current);
  const tryAgain = () => { retryRef.current = true; setQuestion(null); setGiven(undefined); if (seq) void listen(seq); };
  return (
    <Shell
      id="blindfold" title="Follow in your head"
      explainer="Look at the position, then follow the moves without seeing them."
      state={state} maxLevel={maxLevel} moved={moved}
      bestLabel={`${state.best} half moves`}
      onBack={onBack}
      board={!seq ? <SquareBoard coords />
        : phase === 'question' && question ? <SquareBoard onSquare={question.kind === 'where' ? answerWhere : undefined} marks={question.kind === 'what' ? { [question.square]: 'focus' } : {}} coords />
          : phase === 'reveal' ? <Board fen={seq.final.fen()} movableColor="none" shapes={revealShapes} />
            : <Board fen={seq.startFen} movableColor="none" />}
      look={phase === 'reveal' && seq ? { fen: seq.startFen, line: seq.moves.map((m) => m.lan), side: null, at: seq.moves.length, orientation: 'white', onNext: again } : null}
      actions={(
        <>
          <Button variant="quiet" onClick={onBack}>All drills</Button>
          {phase === 'study' && seq && <Button className="end" onClick={() => void listen(seq)}>Start</Button>}
          {phase === 'reveal' && !correct && <Button variant="plain" onClick={tryAgain}>Try again</Button>}
          {phase === 'reveal' && <Button className="end" onClick={again}>Next</Button>}
          {phase === 'error' && <Button className="end" onClick={again}>Try again</Button>}
        </>
      )}
    >
      {phase === 'loading' && <p className="ui-muted">Setting up a position</p>}
      {phase === 'error' && <p className="ui-error">No position could be loaded. {err}</p>}
      {seq && phase === 'study' && (
        <>
          <p className="ui-prompt">{isBook ? seq.source : 'From a real game'}</p>
          <p>{n} half moves will be {voiceMode ? 'read out' : 'shown one by one as text'}. The board stays as it is, follow them in your head.</p>
          {speechAvailable() && (
            <Field label="Read the moves out">
              <Switch label="Read the moves out" on={voiceMode} onChange={(v) => { setVoiceMode(v); localStorage.setItem(VOICE_KEY, v ? '1' : '0'); }} />
            </Field>
          )}
        </>
      )}
      {seq && phase === 'listen' && (
        <>
          <p className="v-ask">{flashText || (voiceMode ? 'Listen' : '')}</p>
          <p className="ui-muted">Move {Math.min(spoke + 1, n)} of {n}</p>
        </>
      )}
      {seq && question && phase === 'question' && (
        <>
          <p className="ui-prompt">{question.prompt}</p>
          {question.kind === 'where' ? <p className="ui-muted">Click the square.</p> : <PiecePalette onPick={answerWhat} selected="none" emptyLabel="Nothing" />}
        </>
      )}
      {seq && question && phase === 'reveal' && (
        <>
          <Verdict tone={correct ? 'right' : 'wrong'} title={question.kind === 'where'
            ? `${correct ? 'Right' : 'No'}, the ${question.color} ${question.role} is on ${question.answer}.`
            : `${correct ? 'Right' : 'No'}, on ${question.square} ${question.answer ? `stands the ${describe(question.answer)}` : 'there is nothing'}.`}>
            {!correct && given !== undefined && <p>You said {typeof given === 'string' ? given : given ? `the ${describe(given)}` : 'nothing'}.</p>}
          </Verdict>
          <p>{moveName(numberedSans(seq).join(' '))}</p>
          <p className="ui-muted">{seq.source}</p>
        </>
      )}
    </Shell>
  );
}
