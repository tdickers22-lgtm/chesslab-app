import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { KIND_NAME, STATIC_ENTRIES, gameLinkOf, pasted, type SearchEntry } from '../../../shared/search';
import { api } from '../lib/api';
import { bookEntries } from '../pages/books/catalogue';
import { keepKeys } from '../lib/keys';
import { answers } from '../lib/searchAnswers';
import '../ui/ui.css';

const KEPT = 'chesslab.search';
let fromServer: SearchEntry[] | null = null;
const kept = (): SearchEntry[] | null => { try { return JSON.parse(localStorage.getItem(KEPT) ?? 'null'); } catch { return null; } };

export function useSearchEntries(): SearchEntry[] {
  const [theirs, setTheirs] = useState(() => fromServer ??= kept());
  useEffect(() => {
    let live = true;
    api<{ entries: SearchEntry[] }>('/search/index', { priority: 'high' }).then((r) => {
      fromServer = r.entries;
      if (live) setTheirs(r.entries);
      try { localStorage.setItem(KEPT, JSON.stringify(r.entries)); } catch {  }
    }).catch(() => {  });
    return () => { live = false; };
  }, []);
  return useMemo(() => [...STATIC_ENTRIES, ...bookEntries(), ...(theirs ?? [])], [theirs]);
}

export function useAnswers(q: string): SearchEntry[] {
  const all = useSearchEntries();
  const [game, setGame] = useState<{ link: string; id: string | null } | null>(null);
  const link = gameLinkOf(q);
  useEffect(() => {
    if (!link) { setGame(null); return; }
    let live = true;
    api<{ id: string | null }>(`/search/game?link=${encodeURIComponent(link)}`).then((r) => { if (live) setGame({ link, id: r.id }); }).catch(() => { if (live) setGame({ link, id: null }); });
    return () => { live = false; };
  }, [link]);
  return useMemo(() => answers(all, q, game), [all, q, game]);
}

export function SearchBox({ onGo, autoFocus }: { onGo?: () => void; autoFocus?: boolean }) {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const hits = useAnswers(q);
  useEffect(() => { list.current?.querySelector('.sel')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const go = (to: string) => { onGo?.(); nav(to); };
  return (
    <>
      <input
        type="search" autoFocus={autoFocus} value={q} role="combobox" aria-expanded="true" aria-controls="search-hits" aria-activedescendant={hits[at] ? `hit-${at}` : undefined}
        aria-label="Search" placeholder="Search, or paste a FEN or a game link" autoComplete="off" spellCheck={false}
        onChange={(e) => { setQ(e.target.value); setAt(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setAt((n) => Math.min(n + 1, hits.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(n - 1, 0)); }
          else if (e.key === 'Enter' && hits[at]) { e.preventDefault(); go(hits[at].to); }
        }}
      />
      <div className="ui-hits" id="search-hits" role="listbox" aria-label="Results" ref={list}>
        {hits.map((e, n) => (
          <div key={e.to} id={`hit-${n}`} role="option" aria-selected={n === at} className={`ui-hit${n === at ? ' sel' : ''}`} data-to={e.to}
            onPointerMove={() => setAt(n)} onClick={() => go(e.to)}>
            <span className="name">{e.label}</span>
            <span className="where">{KIND_NAME[e.kind]}</span>
            <span className="note">{e.hint}</span>
          </div>
        ))}
        {!hits.length && <p className="ui-empty">{gameLinkOf(q) ? 'Looking for this game' : pasted(q) === 'position' ? 'This is not a whole position. A FEN has eight rows and both kings.' : 'Nothing with that name.'}</p>}
      </div>
    </>
  );
}

export default function SearchDialog({ onClose }: { onClose: () => void }) {
  const before = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', onKey);
    const was = before.current;
    return () => { window.removeEventListener('keydown', onKey); if (document.body.contains(was)) was?.focus?.(); };
  }, [onClose]);
  return (
    <div className="ui-sheet-backdrop" onClick={onClose}>
      <div className="ui-sheet ui-search" role="dialog" aria-modal="true" aria-label="Search" onClick={(e) => e.stopPropagation()} onKeyDown={keepKeys}>
        <SearchBox autoFocus onGo={onClose} />
        <button type="button" className="ui-btn quiet phone-close" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
