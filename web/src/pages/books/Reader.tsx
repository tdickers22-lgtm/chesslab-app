import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { Button, ButtonLink } from '../../ui/Button';
import { BarActions, usePageBar } from '../../ui/Page';
import { bookmark, bookPage, fileFor, validPage, type Book } from './catalogue';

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
    task.promise.then(doc => {
      if (!live) return;
      if (doc.numPages !== book.pages) setFailed(true);
      else setPdf(doc);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; void task.destroy().catch(() => {}); };
  }, [book]);
  return { pdf, failed };
}

type Zoom = 'page' | 'workbook' | number;

function BookPage({ book, page, zoom, measured }: {
  book: Book; page: number; zoom: Zoom; measured: (scale: number) => void;
}) {
  const { pdf, failed } = useBook(book);
  const view = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [rendered, setRendered] = useState<number | null>(null);
  const [pageError, setPageError] = useState(false);

  useLayoutEffect(() => {
    const node = view.current!;
    const resize = new ResizeObserver(() => setSize({ width: node.clientWidth, height: node.clientHeight }));
    resize.observe(node);
    return () => resize.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || !pdf || !width) return;
    let live = true;
    let task: RenderTask | undefined;
    setPageError(false);
    setRendered(null);
    void pdf.getPage(page).then(async sheet => {
      if (!live) return;
      const base = sheet.getViewport({ scale: 1 });
      const fit = Math.min(1, (height - 2) * base.width / (width * base.height));
      const scale = zoom === 'page' ? fit : zoom === 'workbook' ? Math.min(1, 470/width) : zoom;
      measured(scale);
      const cssWidth = width * scale;

      const ratio = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(3_000_000 * base.width / base.height) / cssWidth);
      const viewport = sheet.getViewport({ scale: cssWidth * ratio / base.width });
      el.width = Math.ceil(viewport.width);
      el.height = Math.ceil(viewport.height);
      el.style.width = `${cssWidth}px`;
      task = sheet.render({ canvas: el, viewport });
      try { await task.promise; } finally { sheet.cleanup(); }
      if (live) {
        setRendered(page);
        try { localStorage.setItem(bookmark(book), String(page)); } catch {  }
      }
    }).catch(() => { if (live) setPageError(true); });
    return () => { live = false; task?.cancel(); };
  }, [pdf, page, width, height, zoom, book, measured]);
  useLayoutEffect(() => { if (zoom === 'page' || zoom === 1) view.current?.scrollTo(0, 0); }, [zoom]);
  useLayoutEffect(() => { view.current?.scrollTo(0, 0); }, [page]);

  const ready = rendered === page && !failed && !pageError;
  return (
    <div className="bk-view" ref={view} tabIndex={0} role="region" aria-label="Book page">
      {(failed || pageError) ? <p role="alert">Unable to display this page. <a href={fileFor(book)} download>Download PDF</a></p>
        : !ready && <p role="status">Loading page {page}</p>}
      <canvas ref={canvas} style={{ visibility: ready ? 'visible' : 'hidden' }}
        role="img" aria-label={`${book.title}, PDF page ${page}`} data-page={ready ? page : undefined} />
    </div>
  );
}

export default function Reader({ book, page }: { book: Book; page: number }) {
  const navigate = useNavigate();
  usePageBar(book.title);
  const [preference, setZoom] = useState<Zoom | null>(null);
  const [measured, setMeasured] = useState(1);
  const [draft, setDraft] = useState(String(page));
  const chapter = book.chapters.find(c => c.page === page);
  const zoom = preference ?? (book.slug === 'pawn-plans' ? 'workbook' : chapter?.fen ? 'page' : 1);
  const scale = typeof zoom === 'number' ? zoom : measured;
  const zoomStep = (delta: number) => setZoom(Math.min(2.5, Math.max(0.25, Math.round((scale + delta) * 100) / 100)));
  const go = useCallback((next: number) => {
    if (next >= 1 && next <= book.pages) navigate(bookPage(book, next), { replace: true });
  }, [book, navigate]);
  useEffect(() => setDraft(String(page)), [page]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.defaultPrevented) return;
      if ((e.target as HTMLElement)?.closest('input, select, textarea, [contenteditable], [role="dialog"]')) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      go(page + (e.key === 'ArrowLeft' ? -1 : 1));
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [go, page]);
  const submit = () => {
    const next = validPage(book, draft);
    if (next && next !== page) go(next);
    setDraft(String(next ?? page));
  };
  return (
    <section className="bk-reader" aria-label={book.title}>
      <BarActions><ButtonLink variant="plain" size="sm" to="/books">All books</ButtonLink></BarActions>
      <div className="bk-tools">
        <div className="bk-chapters">
          <select aria-label="Jump to chapter" value={chapter?.page ?? ''} onChange={e => go(Number(e.target.value))}>
            <option value="" disabled>Chapters</option>
            {book.chapters.map(c => <option value={c.page} key={c.page}>{c.title}, page {c.page}</option>)}
          </select>
          {chapter?.fen && <ButtonLink variant="plain" size="sm" to={`/games/board?fen=${encodeURIComponent(chapter.fen)}`}>Open on a board</ButtonLink>}
        </div>
        <div className="bk-controls">
          <Button variant="plain" size="sm" aria-label="Previous page" disabled={page === 1} onClick={() => go(page - 1)}>Back</Button>
          <form onSubmit={e => { e.preventDefault(); submit(); }}>
            <input aria-label="PDF page" inputMode="numeric" value={draft} onChange={e => setDraft(e.target.value)} onFocus={e => e.target.select()} onBlur={submit} />
            <span> of {book.pages}</span>
          </form>
          <Button size="sm" aria-label="Next page" disabled={page === book.pages} onClick={() => go(page + 1)}>Next</Button>
          <div className="bk-zoom">
            <Button variant="plain" size="sm" aria-label="Zoom out" disabled={scale <= 0.25} onClick={() => zoomStep(-0.25)}>−</Button>
            <Button variant="plain" size="sm" title={zoom === 'page' ? 'Fit to width' : 'Fit entire page'}
              aria-label={zoom === 'page' ? 'Fit to width' : 'Fit entire page'} onClick={() => setZoom(zoom === 'page' ? 1 : 'page')}>
              {zoom === 'page' ? 'Page' : zoom === 1 ? 'Width' : `${Math.round(scale * 100)}%`}
            </Button>
            <Button variant="plain" size="sm" aria-label="Zoom in" disabled={scale >= 2.5} onClick={() => zoomStep(0.25)}>+</Button>
          </div>
          <a className="bk-dl" download href={fileFor(book)}>Download</a>
        </div>
      </div>
      <BookPage book={book} page={page} zoom={zoom} measured={setMeasured} />
    </section>
  );
}
