import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../ui/Button';
import { bookmark, bookPage, GONE, pageNow } from './catalogue';

interface Old { slug: string; page: number | null;  asked: boolean }
function saved(slug: string): number | null {
  try { const n = Number(localStorage.getItem(bookmark(slug))); return Number.isInteger(n) && n > 0 ? n : null; } catch { return null; }
}
export function GoneNotes({ asked, page, onClose }: { asked: string | null; page: string | null; onClose: () => void }) {
  const [, again] = useState(0);
  const old: Old[] = Object.keys(GONE).flatMap((slug): Old[] => {
    if (slug === asked) return [{ slug, page: Number(page) > 0 ? Math.trunc(Number(page)) : saved(slug), asked: true }];
    const at = saved(slug);
    return at ? [{ slug, page: at, asked: false }] : [];
  });
  if (!old.length) return null;
  const done = (o: Old) => { try { localStorage.removeItem(bookmark(o.slug)); } catch {  } again((n) => n + 1); if (o.asked) onClose(); };
  return (
    <div className="bk-gone" role="status">
      {old.map((o) => {
        const gone = GONE[o.slug], now = pageNow(o.slug, o.page);
        return (
          <div key={o.slug}>
            <p>{now
              ? <>{gone.title} is now the edition in modern notation, with other page numbers{o.page ? `, so your bookmark on page ${o.page} was reset` : ''}. {o.page && now.page > 1 ? <>What you were reading begins on <Link to={bookPage(now.book, now.page)}>page {now.page}</Link>.</> : <Link to={bookPage(now.book, now.page)}>Open it</Link>}</>
              : <>{gone.title} is not on the shelf any more. {gone.why}</>}</p>
            <Button variant="quiet" size="sm" onClick={() => done(o)}>Close</Button>
          </div>
        );
      })}
    </div>
  );
}
