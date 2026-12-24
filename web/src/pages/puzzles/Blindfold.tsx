import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { BlindOwn } from '../../../../shared/modes';
import type { Puzzle } from '../../../../shared/types';
import { api } from '../../lib/api';
import { moveName, pref, usePrefs } from '../../lib/settings';
import { BarRating, RatedLine, useRated } from '../../ratings/SectionRating';
import { outbox, useTrainer } from '../../trainer/browser';
import { played } from '../../trainer/say';
import type { Task } from '../../trainer/trainer';
import TrainerView from '../../trainer/TrainerView';
import { Button } from '../../ui/Button';
import { Field, Range, Select } from '../../ui/Controls';
import EmptyState from '../../ui/EmptyState';
import { Page } from '../../ui/Page';
import { Segmented } from '../../ui/Tabs';
import { atMove } from './cardTask';
import { hush, onVoices, rate, setRate, setVoiceName, speak, voiceName, voices } from './speech';
import { lineText, useNext } from './useNext';
import './puzzles.css';

type Kind = 'empty' | 'diagram';
interface Item {
  kind: Kind;

  shown: string | null;

  men?: string;

  moves: string; words: string;
  puzzle?: Puzzle; ahead?: number; own?: BlindOwn;
}
const say = (fen: string, moves: readonly string[]) => api<{ said: Array<{ text: string; san: string }> }>('/blind/say', { json: { fen, moves } }).then((r) => r.said);
const KEY = 'chesslab.blind.kind';
const last = (): Kind => { try { return localStorage.getItem(KEY) === 'diagram' ? 'diagram' : 'empty'; } catch { return 'empty'; } };

export default function Blindfold() {
  const [q, setQ] = useSearchParams(), his = usePrefs();
  const kind: Kind = q.get('kind') === 'diagram' ? 'diagram' : q.get('kind') === 'empty' ? 'empty' : last();
  const [got, take] = useRated(), section = `blind.${kind}`, [tally, setTally] = useState({ right: 0, not: 0 });
  const [peek, setPeek] = useState(false), peeked = useRef(false), now = useRef<Item | null>(null), turn = useRef(0);

  const [t, s] = useTrainer((task, a) => {
    setTally((x) => (a.ok ? { ...x, right: x.right + 1 } : { ...x, not: x.not + 1 }));
    const x = now.current, base = { timeMs: a.timeMs, ts: Date.now() };
    if (x?.own) outbox.send('/modes/answer', { ...base, mode: 'blind', kind: 'own', item: x.own.id, choice: peeked.current ? 'peek' : undefined, ok: a.ok }, { ok: take(task.key) });
    else if (x?.puzzle) {
      outbox.send('/model/attempt', { ...base, track: 'blind', puzzleId: x.puzzle.id, success: a.ok, moves: a.moves, peek: peeked.current, ahead: x.ahead },
        { ok: take(task.key) });
    }
  });
  const speakAll = useCallback((x: Item | null) => { if (x) { hush(); speak([x.men, x.words].filter(Boolean).join(' ')); } }, []);

  const { data, busy, error, next } = useNext<Item>(t, async () => {
    hush();
    const signal = AbortSignal.timeout(20_000);
    let r: { data: Item; task: Task } | null = null;
    if (kind === 'diagram' && turn.current++ % 3 !== 2) {
      const { item: o } = await api<{ item: BlindOwn | null }>('/modes/next/blind', { signal });
      if (o) {
        const said = await say(o.fen, o.ahead), at = o.ahead.reduce((f, u) => played(f, u)!.fen, o.fen);
        r = { data: { kind, shown: o.fen, own: o, moves: lineText(o.fen, said.map((m) => m.san)), words: `Then: ${said.map((m) => m.text).join('. ')}.` }, task: { key: o.id.replace(/\./g, '-'), fen: at, line: [o.best] } };
      }
    }
    if (!r) {
      const d = await api<{ puzzle: Puzzle; ahead?: number }>(`/model/next?track=blind${kind === 'diagram' ? '&kind=diagram' : ''}`, { signal });
      const p = d.puzzle, ahead = d.ahead ?? 1, given = p.moves.slice(0, ahead), said = await say(p.fen, given), at = given.reduce((f, u) => played(f, u)!.fen, p.fen);
      const men = kind === 'empty' ? (await api<{ text: string }>(`/blind/describe?fen=${encodeURIComponent(p.fen)}`)).text.replace(/^.*? to move[^.]*\. /, '') : undefined;
      r = {
        data: { kind, shown: kind === 'empty' ? null : p.fen, men, puzzle: p, ahead: d.ahead, moves: lineText(p.fen, said.map((m) => m.san)), words: `Then: ${said.map((m) => m.text).join('. ')}.` },
        task: { key: p.id, puzzleId: p.id, fen: at, line: p.moves.slice(ahead), lineIsAll: true },
      };
    }
    now.current = r.data; peeked.current = false; setPeek(false);
    if (pref('calc.speak')) speakAll(r.data);
    return r;
  });
  useEffect(() => { next(); return hush; }, [next, kind]);

  const heard = useRef(0), n = s.frames.length;
  useEffect(() => {
    if (n <= 1) { heard.current = n; return; }
    if (n <= heard.current) return;
    heard.current = n;
    const f = s.frames[n - 1], from = s.frames[n - 2];
    if (s.phase !== 'solving' || !f?.last || !pref('calc.speak')) return;
    const uci = s.task?.line[n - 2];
    if (uci) void say(from.fen, [uci]).then(([m]) => speak(m.text)).catch(() => {  });
  }, [n, s]);

  const [list, setList] = useState(voices), [voice, setVoice] = useState(voiceName), [speed, setSpeed] = useState(rate);
  useEffect(() => onVoices(() => setList(voices())), []);
  const veil = useMemo(() => ({ fen: data?.shown ?? null, lift: peek }), [data, peek]);
  const choose = (k: Kind) => { try { localStorage.setItem(KEY, k); } catch {  } setQ({ kind: k }, { replace: true }); };
  const kinds = <Segmented label="What you see" value={kind} onChange={choose} options={[{ value: 'empty' as Kind, label: 'Empty board' }, { value: 'diagram' as Kind, label: 'Old diagram' }]} />;
  if (error) return <Page>{kinds}<EmptyState title="No position came back" body={error} action={<Button onClick={next}>Try again</Button>} /></Page>;

  const veiled = !!data && s.phase !== 'done' && s.phase !== 'replied' && !peek, r = got[s.task?.key ?? ''];
  const since = s.frames.slice(1).map((f) => f.san!), line = data && s.task ? lineText(s.task.fen, since) : '';
  return (
    <TrainerView t={t} s={s} loading={busy ? 'Finding a position' : null} onNext={next} autoNext={his['puzzles.next']} veil={veil}
      prompt={kind === 'empty' ? 'Find the best move without seeing the pieces.' : 'The board is some moves old. Play the moves in your head, then find the best one.'}
      more={veiled && !s.result && <Button variant="plain" onClick={() => { peeked.current = true; setPeek(true); }} title="Counts as half a loss">Look</Button>}
      head={his['calc.speak'] && data && s.result === null && !busy && <Button variant="quiet" size="sm" onClick={() => speakAll(data)}>Say it again</Button>}
      outcome={data && (
        <RatedLine section={section} got={r} puzzle={data.puzzle?.rating} note={peeked.current && s.result === 'solved' ? 'You looked, so it counts half' : undefined}>
          {data.own && <p className="ui-muted">From your game, move {Math.ceil(data.own.ply / 2)}.</p>}
        </RatedLine>
      )}
      source={data?.own ? <p><Link to={atMove(data.own.game, data.own.ply)}>Open the game</Link></p> : data?.puzzle?.gameUrl && <p><a href={data.puzzle.gameUrl} target="_blank" rel="noreferrer">The game it comes from, on Lichess</a></p>}
      foot={(
        <>
          <div className="pz-kinds only-phone">{kinds}</div>
          <p className="kv"><span>Now <b>{tally.right}</b> right, <b>{tally.not}</b> not</span></p>
          {his['calc.speak'] && list.length > 0 && (
            <details className="pz-voice"><summary>Voice</summary>
              <Field label="Voice"><Select label="Voice" value={list.some((v) => v.name === voice) ? voice : list[0].name} options={list.map((v) => ({ value: v.name, label: v.name }))} onChange={(v) => { setVoice(v); setVoiceName(v); speak('Knight takes on e5, check.'); }} /></Field>
              <Field label="Speed"><Range label="Speed" min={0.7} max={1.3} step={0.1} unit="x" value={speed} onChange={(v) => { setSpeed(v); setRate(v); }} /></Field>
            </details>
          )}
        </>
      )}
    >
      <BarRating id={section} />
      <div className="pz-kinds hide-phone">{kinds}</div>
      {data && !busy && (veiled || !s.result) && (
        <div className="pz-words">
          {data.men && <p>{data.men}</p>}
          <p className="tr-line">{data.men ? 'Then ' : 'Played since: '}<b>{moveName(data.moves)}</b></p>
          {line && <p className="tr-line">And now {moveName(line)}</p>}
        </div>
      )}
    </TrainerView>
  );
}
