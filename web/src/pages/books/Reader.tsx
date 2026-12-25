import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Chess } from 'chess.js';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import Board from '../../components/Board';
import { usePhone } from '../../lib/usePhone';
import { useOver } from '../../trainer/useOver';
import { Button, ButtonLink } from '../../ui/Button';
import { Moves, useStepKeys } from '../../ui/Moves';
import { BarActions, usePageBar } from '../../ui/Page';
import { Sheet } from '../../ui/Sheet';
import { StepBar, ToMove } from '../../ui/StepBar';
import { Segmented } from '../../ui/Tabs';
import Analysis from '../Analysis';
import { bookPage, chapterAt, fileFor, validPage, type Book } from './catalogue';
import { isRead } from './now';
import { About, PracticeLinks, Tick } from './parts';
import { backToBook, diagramsOn, fromDiagram, fromGame, movesShown, nextOnBoard, openOn, otherSide, pageOfMove, play, pliesBefore, positionsOf, stepsOf, type Diagram, type Positions, type Shown } from './positions';
import { practicesOf } from './practice';
import { atPage, useShelf } from './useShelf';

GlobalWorkerOptions.workerSrc = workerUrl;

function useBook(book: Book) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const task = getDocument({
      url: fileFor(book), disableStream: true, disableAutoFetch: true, rangeChunkSize: 256 * 1024,
      wasmUrl: new URL('/pdfjs/wasm/', location.origin).href,
      standardFontDataUrl: new URL('/pdfjs/standard_fonts/', location.origin).href,
      useWorkerFetch: true,
    });
    task.promise.then((doc) => {
      if (!live) return;
      if (doc.numPages !== book.pages) setFailed(true);
      else setPdf(doc);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; void task.destroy().catch(() => {}); };
  }, [book]);
  return { pdf, failed };
}

type Zoom = 'page' | number;

const READ_AT = 1.4;

const PAPER = { w: 612, h: 792 };

const READ_MS = 8_000;

function BookPage({ book, page, mark, zoom, measured, spots, picked, follow, onSpot, foot }: {
  book: Book; page: number;  mark: 'read' | 'peek' | null; zoom: Zoom; measured: (scale: number) => void;
  spots: Diagram[];  picked?: Diagram;  follow: boolean; onSpot: (d: Diagram) => void; foot: ReactNode;
}) {
  const { pdf, failed } = useBook(book), view = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 }), [rendered, setRendered] = useState<number | null>(null), [pageError, setPageError] = useState(false);
  const [paper, setPaper] = useState(0), [left, right] = book.margins ?? [0, 0];

  useLayoutEffect(() => {
    const node = view.current!;

    let at = 0, hidden = false;
    const resize = new ResizeObserver(() => {
      if (!node.clientWidth) { hidden = true; return; }
      if (hidden) { hidden = false; node.scrollTop = at; }
      setSize({ width: node.clientWidth, height: node.clientHeight });
    });
    const scrolled = () => { if (node.clientWidth && !hidden) at = node.scrollTop; };
    resize.observe(node);
    node.addEventListener('scroll', scrolled, { passive: true });
    node.focus({ preventScroll: true });
    return () => { resize.disconnect(); node.removeEventListener('scroll', scrolled); };
  }, []);
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || !pdf || !width) return;
    let live = true, task: RenderTask | undefined;
    setPageError(false); setRendered(null);
    void pdf.getPage(page).then(async (sheet) => {
      if (!live) return;
      const base = sheet.getViewport({ scale: 1 }), text = 1 - left - right;
      const read = Math.min(width / (base.width * text), Math.max(READ_AT, 0.72 * width / base.width)), whole = Math.min(read, (height - 2) / base.height);
      const scale = zoom === 'page' ? whole : read * zoom, cssWidth = base.width * scale;
      measured(scale / read);

      const ratio = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(3_000_000 * base.width / base.height) / cssWidth);
      const viewport = sheet.getViewport({ scale: cssWidth * ratio / base.width });
      el.width = Math.ceil(viewport.width); el.height = Math.ceil(viewport.height);
      setPaper(cssWidth);
      task = sheet.render({ canvas: el, viewport });
      try { await task.promise; } finally { sheet.cleanup(); }
      if (live) setRendered(page);
    }).catch(() => { if (live) setPageError(true); });
    return () => { live = false; task?.cancel(); };
  }, [pdf, page, width, height, zoom, book, measured, left, right]);
  useLayoutEffect(() => { view.current?.scrollTo(0, 0); }, [page, zoom]);

  const ready = rendered === page && !failed && !pageError;
  useEffect(() => { if (ready && mark) atPage(book, page, { peek: mark === 'peek' }); }, [ready, book, page, mark]);

  useEffect(() => {
    if (!ready || !mark) return;
    let left = READ_MS;
    const t = window.setInterval(() => { if (document.visibilityState === 'visible' && (left -= 1_000) <= 0) { window.clearInterval(t); atPage(book, page, { seen: true, peek: mark === 'peek' }); } }, 1_000);
    return () => window.clearInterval(t);
  }, [ready, book, page, mark]);

  const vars = { '--paper': `${paper}px`, '--shown': 1 - left - right, '--off': -left } as CSSProperties;
  return (
    <div className="bk-view" ref={view} tabIndex={0} role="region" aria-label="Book page">
      {(failed || pageError) ? <p role="alert">This page cannot be shown. <a href={fileFor(book)} download>Download the PDF</a></p>
        : !ready && <p role="status">Loading page {page}</p>}
      <div className="bk-sheet" style={vars}>
        <div className="bk-leaf" hidden={!paper}>
          <canvas ref={canvas} className={ready ? '' : 'wait'} role="img" aria-label={`${book.title}, PDF page ${page}`} data-page={ready ? page : undefined} />
          {ready && spots.map((d) => <Spot key={d.at.join()} d={d} on={d === picked} follow={follow} onClick={() => onSpot(d)} />)}
        </div>
      </div>
      {ready && foot}
    </div>
  );
}

function Spot({ d, on, follow, onClick }: { d: Diagram; on: boolean; follow: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (on && follow) ref.current?.scrollIntoView({ block: 'nearest' }); }, [on, follow]);
  const at = { left: `${100 * d.at[0] / PAPER.w}%`, top: `${100 * d.at[1] / PAPER.h}%`, width: `${100 * d.at[2] / PAPER.w}%` };
  return <button ref={ref} type="button" className="bk-spot" style={at} aria-pressed={on} aria-label="Put this diagram on the board" title="Put it on the board" onClick={onClick} />;
}

function BoardPanel({ shown, set, page, next, onNext, analyse, flipped, flip }: {
  shown: Shown | null; set: (s: Shown) => void; page: number; next: number | null; onNext: () => void; analyse: () => void; flipped: boolean; flip: () => void;
}) {
  const sans = useMemo(() => (shown ? movesShown(shown) : []), [shown]), steps = useMemo(() => (shown ? stepsOf(shown.start, sans) : []), [shown?.start, sans]);
  if (!shown) return <div className="bk-none"><p>Nothing on page {page} goes on the board.</p>{next && <Button variant="plain" size="sm" onClick={onNext}>Next position, page {next}</Button>}</div>;
  const at = Math.min(shown.at, steps.length - 1), cur = steps[at], side = cur.fen.split(' ')[1] === 'b' ? 'black' as const : 'white' as const;
  const unsaid = shown.diagram?.side === false && !shown.at && !shown.own, turned = unsaid ? otherSide(shown.start) : null;
  return (
    <>
      <p className="bk-what"><b>{shown.title}</b>{shown.note && <span className="ui-muted"> {shown.note}</span>}</p>
      <div className="bk-sq"><Board fen={cur.fen} orientation={flipped ? 'black' : 'white'} lastMove={cur.last} movableColor={side}
        onMove={(from, to, promo) => {
          const made = sanOf(cur.fen, from, to, promo);
          if (made) set(play({ ...shown, at }, made));
        }} /></div>
      <div className="bk-steps"><StepBar at={at} end={steps.length - 1} onGo={steps.length > 1 ? (i) => set({ ...shown, at: i }) : undefined} onFlip={flip} /><span className="fill" /><ToMove side={side} /></div>
      {unsaid && <p className="ui-muted">The book does not say who moves.{turned && <> <Button variant="quiet" size="sm" onClick={() => set({ ...shown, start: turned })}>Give the move to {side === 'white' ? 'Black' : 'White'}</Button></>}</p>}
      {shown.own && <p className="ui-row"><span className="ui-muted">Your own moves from here.</span><Button variant="plain" size="sm" onClick={() => set(backToBook(shown))}>Back to the book</Button></p>}
      <p className="ui-row"><Button variant="plain" size="sm" onClick={analyse}>Open on the analysis board</Button></p>
      {sans.length > 0
        ? <div className="bk-line"><Moves sans={sans.slice(0, steps.length - 1)} at={at} first={pliesBefore(shown.start)} marked={shown.own ? (i) => i >= shown.own!.from : undefined} onGo={(i) => set({ ...shown, at: i })} /></div>
        : <p className="ui-muted">Move the pieces to try your idea.</p>}
    </>
  );
}
function sanOf(fen: string, from: string, to: string, promotion?: string): string | null {
  try { return new Chess(fen).move({ from, to, promotion }).san; } catch { return null; }
}

export default function Reader({ book, page }: { book: Book; page: number }) {
  const navigate = useNavigate(), phone = usePhone(), whole = useOver(), { places, ready } = useShelf(), at = chapterAt(book, page), chapter = at?.chapter ?? null;
  usePageBar(book.title, whole.over ? 'analysis' : phone ? null : book.author);
  const [zoom, setZoom] = useState<Zoom>(book.slug === 'pawn-plans' && !phone ? 0.7 : 1), [scale, setMeasured] = useState(1), [draft, setDraft] = useState(String(page));
  const [data, setData] = useState<Positions | null>(null), [shown, setShown] = useState<Shown | null>(null), [flipped, setFlipped] = useState(false);
  const hasBoard = !!book.board || book.chapters.some((c) => c.fen), [tab, setTab] = useState<'board' | 'contents'>(book.board || book.chapters.some((c) => c.fen && c.page === page) ? 'board' : 'contents'), [sheet, setSheet] = useState<'board' | 'contents' | null>(null);

  const [keys, setKeys] = useState<'page' | 'moves'>('page');

  useEffect(() => { if (!book.board) return; let live = true; void positionsOf(book.slug).then((p) => { if (live) setData(p); }); return () => { live = false; }; }, [book]);
  const go = useCallback((next: number) => { if (next >= 1 && next <= book.pages) navigate(bookPage(book, next), { replace: true }); }, [book, navigate]);

  const [opened, setOpened] = useState<number | null>(page), was = useRef(places[book.slug]?.page);
  if (opened === page && !was.current) was.current = places[book.slug]?.page;
  useEffect(() => { if (opened !== page) setOpened(null); }, [page, opened]);
  const peek = opened === page && !!was.current && Math.abs(was.current - page) > 1;

  const byMoves = useRef<number | null>(null);
  useEffect(() => {
    setDraft(String(page));
    if (byMoves.current === page) return;
    byMoves.current = null;
    const own = book.chapters.find((c) => c.page === page && c.fen);
    setShown(data ? openOn(data, page) : own ? { title: own.title, start: own.fen!, sans: [], own: null, at: 0 } : null);
    setKeys('page');
  }, [page, data, book]);
  const show = useCallback((s: Shown) => {
    setShown(s); setKeys('moves');
    const to = s.game && !s.own ? pageOfMove(s.game, s.at) : page;
    if (to !== page) { byMoves.current = to; go(to); }
  }, [page, go]);
  const pick = (d: Diagram) => { const s = data && fromDiagram(data, d); if (s) { setShown(s); setKeys('moves'); if (phone) setSheet('board'); else setTab('board'); } };

  const free = !whole.over && !sheet, count = shown ? movesShown(shown).length : 0;
  useStepKeys(shown?.at ?? 0, count, (i) => shown && show({ ...shown, at: i }), !whole.over && sheet !== 'contents' && (keys === 'moves' || sheet === 'board') && count > 0 && (phone || tab === 'board'));
  const view = () => document.querySelector<HTMLElement>('.bk-view');
  useEffect(() => {
    if (!free) return;
    function key(e: KeyboardEvent) {
      if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.defaultPrevented) return;
      const on = e.target as HTMLElement | null;
      if (on?.closest('input, select, textarea, [contenteditable], [role="dialog"], [role="radiogroup"]')) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { if (keys === 'moves' && count > 0 && (phone || tab === 'board')) return; e.preventDefault(); go(page + (e.key === 'ArrowLeft' ? -1 : 1)); return; }

      if (e.key !== 'PageDown' && (e.key !== ' ' || on?.closest('button, a, summary'))) return;
      const v = view();
      if (!v) return;
      e.preventDefault();
      if (v.scrollTop + v.clientHeight >= v.scrollHeight - 4) go(page + 1); else v.scrollBy({ top: 0.85 * v.clientHeight });
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [go, page, free, keys, count, tab, phone]);

  const touch = useRef<{ x: number; y: number } | null>(null);
  const swiped = (x: number, y: number) => {
    const t = touch.current, v = view(); touch.current = null;
    if (!t || !v || Math.abs(x - t.x) < 70 || Math.abs(y - t.y) > 40 || v.scrollWidth > v.clientWidth + 2) return;
    go(page + (x < t.x ? 1 : -1));
  };

  const submit = () => { const next = validPage(book, draft); if (next && next !== page) go(next); setDraft(String(next ?? page)); };
  const zoomStep = (delta: number) => setZoom(Math.min(2.5, Math.max(0.5, Math.round((scale + delta) * 20) / 20)));
  const analyse = () => {
    if (!shown || whole.over) return;
    const ucis = (from: number, sans: string[], start: string) => stepsOf(start, sans).slice(1 + from).map((s) => s.uci!);
    setSheet(null);
    whole.open({ fen: shown.start, line: ucis(0, shown.sans, shown.start), side: shown.own && { at: shown.own.from, moves: ucis(shown.own.from, movesShown(shown), shown.start) }, at: shown.at, orientation: flipped ? 'black' : 'white' });
  };

  const spots = useMemo(() => (data ? diagramsOn(data, page) : []), [data, page]);
  const picked = !shown || shown.own ? undefined : spots.find((d) => (d === shown.diagram && shown.at === (d.ply ?? 0)) || (!!shown.game && d.game === shown.game.n && d.ply === shown.at));
  const further = data ? nextOnBoard(data, page) : book.chapters.find((c) => c.fen && c.page > page)?.page ?? null;
  const practice = practicesOf(chapter?.practice), next = chapter && book.chapters.find((c) => c.page > chapter.page), games = data && at ? data.games.filter((g) => g.moves && g.page >= at.chapter.page && g.page <= at.end) : [];
  const board = <BoardPanel shown={shown} set={show} page={page} next={further} onNext={() => { if (further) go(further); }} analyse={analyse} flipped={flipped} flip={() => setFlipped((f) => !f)} />;
  const open = (to: number) => { go(to); setSheet(null); };
  const contents = (
    <>
      <ul className="bk-chapters">
        {book.chapters.map((c) => (
          <li key={c.page} className={c === chapter ? 'on' : ''}>
            <Tick book={book} page={c.page} title={c.title} on={isRead(places, book, c)} />
            <Link className="to" replace to={bookPage(book, c.page)} aria-current={c === chapter || undefined} onClick={() => setSheet(null)}>{c.title} <span className="ui-muted">{c.page}</span></Link>
            {c === chapter && games.length > 1 && <ul className="bk-games">{games.map((g) => <li key={g.n}><Link replace to={bookPage(book, g.page)} onClick={(e) => { if (g.page === page) { e.preventDefault(); show(fromGame(g, 0)); } setSheet(null); }}>{g.title} <span className="ui-muted">{g.page}</span></Link></li>)}</ul>}
          </li>
        ))}
      </ul>
      <About book={book} />
    </>
  );

  const foot = at && chapter && page === at.end && (
    <div className="bk-end">
      <p><b>{chapter.title}</b> ends here.</p>
      <p className="ui-row"><Tick book={book} page={chapter.page} title={chapter.title} on={isRead(places, book, chapter)} /><span>Read</span></p>
      <p className="ui-row">
        {practice.map((p) => <ButtonLink key={p.code} variant="plain" size="sm" to={p.to}>{p.label}</ButtonLink>)}
        {next && <Button size="sm" onClick={() => open(next.page)}>Next: {next.title}</Button>}
      </p>
    </div>
  );
  return (
    <>
      {whole.over && <Analysis over={{ ...whole.over, onBack: whole.close, onNext: whole.close, backLabel: 'Back to the book' }} />}
      <div className="tr-keep" hidden={!!whole.over}>
        <section className={`bk-reader${phone ? ' phone' : ''}`} aria-label={book.title} onPointerDownCapture={(e) => setKeys((e.target as HTMLElement).closest('.bk-side, .bk-spot, .ui-sheet') ? 'moves' : 'page')}>
          {!whole.over && <BarActions>{phone
            ? <><Button variant="plain" size="sm" onClick={() => setSheet('contents')}>Chapters</Button>{hasBoard && <Button variant="plain" size="sm" onClick={() => setSheet('board')}>Board</Button>}</>
            : <ButtonLink variant="plain" size="sm" to="/books">All books</ButtonLink>}</BarActions>}
          <div className="bk-main">
            <div className="bk-tools">
              {!phone && <span className="bk-here" title={chapter?.title}>{chapter?.title ?? 'Before the first chapter'}</span>}
              <div className="bk-controls">
                <Button variant="plain" size="sm" aria-label="Previous page" disabled={page === 1} onClick={() => go(page - 1)}>Back</Button>
                <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
                  <input aria-label="PDF page" inputMode="numeric" value={draft} onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.target.select()} onBlur={submit} />
                  <span> of {book.pages}</span>
                </form>
                <Button size="sm" aria-label="Next page" disabled={page === book.pages} onClick={() => go(page + 1)}>Next</Button>
              </div>
              <div className="bk-zoom">
                <Button variant="quiet" size="sm" aria-label="Smaller" title="Smaller" disabled={scale <= 0.5} onClick={() => zoomStep(-0.15)}>{'\u2212'}</Button>
                <Button variant="quiet" size="sm" aria-label="Larger" title="Larger" disabled={scale >= 2.5} onClick={() => zoomStep(0.15)}>+</Button>
                {!phone && <Button variant="quiet" size="sm" onClick={() => setZoom(zoom === 'page' ? 1 : 'page')}>{zoom === 'page' ? 'Full width' : 'Whole page'}</Button>}
              </div>
            </div>
            {peek && <p className="bk-peek"><span>Your bookmark stays on page {was.current} until you turn the page here.</span><Button variant="plain" size="sm" onClick={() => go(was.current!)}>Go to page {was.current}</Button></p>}
            <div className="bk-hold" onTouchStart={(e) => { const t = e.touches[0]; touch.current = e.touches.length === 1 && t.clientX > 24 ? { x: t.clientX, y: t.clientY } : null; }} onTouchEnd={(e) => { const t = e.changedTouches[0]; swiped(t.clientX, t.clientY); }}>
              <BookPage book={book} page={page} mark={ready ? (peek ? 'peek' : 'read') : null} zoom={zoom} measured={setMeasured} spots={spots} picked={picked} follow={keys === 'moves'} onSpot={pick} foot={foot} />
            </div>
          </div>
          {!phone && (
            <aside className="bk-side" aria-label="Board and chapters">
              {hasBoard && <Segmented value={tab} options={[{ value: 'board', label: 'Board' }, { value: 'contents', label: 'Chapters' }]} onChange={setTab} label="Beside the page" />}
              <div className="bk-panel">{tab === 'board' ? <>{board}<PracticeLinks items={practice} lead="Practise this chapter:" /></> : contents}</div>
            </aside>
          )}
          {phone && <Sheet open={sheet === 'board'} onClose={() => setSheet(null)} title="Board">{board}<PracticeLinks items={practice} lead="Practise this chapter:" /></Sheet>}
          {phone && <Sheet open={sheet === 'contents'} onClose={() => setSheet(null)} title={book.title} actions={<ButtonLink variant="quiet" size="sm" to="/books">All books</ButtonLink>}>{contents}</Sheet>}
        </section>
      </div>
    </>
  );
}
