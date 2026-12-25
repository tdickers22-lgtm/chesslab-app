import { Link } from 'react-router-dom';
import { openingTag, type BookFacts } from '../../../../shared/books';
import { bookOf, bookPage, chapterAt } from './catalogue';
import { BANDS, BUY, LATER, type Buy } from './buyList';
import { spoken } from './now';
import { PracticeLinks } from './parts';
import { practicesOf } from './practice';
import { useShelf } from './useShelf';

function ownGames(b: Buy, facts: BookFacts | null): string | null {
  const o = b.opening && facts?.openings.find((x) => openingTag(x.name) === b.opening);
  return o ? `You had the ${spoken(o.name)} in ${o.n} of your games as ${o.color === 'white' ? 'White' : 'Black'}, and scored ${Math.round(100 * o.score)}%.` : null;
}

export function ToBuy() {
  const { facts } = useShelf(true);
  return (
    <>
      <p className="ui-muted">These are sold, so they are not in ChessLab. The first is the one to get first. Where it says for whom, the numbers are from <a href={BANDS} target="_blank" rel="noreferrer">the list of ChessDojo</a>, on its own rating scale.</p>
      <div className="bk-buys">
        {BUY.map((b) => {
          const mine = ownGames(b, facts), free = b.free && bookOf(b.free.slug), at = free && chapterAt(free, b.free!.page);
          return (
            <article className="bk-buy" key={b.title}>
              <div>
                <p className="need">{b.need}</p>
                <h3>{b.title}</h3>
                <p className="ui-muted">{b.author}. {b.publisher}, {b.year}{b.band ? `. For ${b.band}` : ''}</p>
                <p><a href={b.contents} target="_blank" rel="noreferrer">Look inside</a></p>
              </div>
              <div>
                <p>{b.why}{mine ? ` ${mine}` : ''}</p>
                <p><b>Start with</b> {b.start.charAt(0).toLowerCase() + b.start.slice(1)}</p>
                <PracticeLinks items={practicesOf(b.practice)} lead="Practise here:" />
                {free && at && <p className="ui-muted">Until you have it: <Link to={bookPage(free, b.free!.page)}>{at.chapter.title}</Link> in {free.title}.</p>}
              </div>
            </article>
          );
        })}
      </div>
      <h2>Later</h2>
      <ul className="bk-later">{LATER.map((l) => <li key={l.title}><b>{l.title}</b>, {l.author}. <span className="ui-muted">{l.why}</span></li>)}</ul>
    </>
  );
}
