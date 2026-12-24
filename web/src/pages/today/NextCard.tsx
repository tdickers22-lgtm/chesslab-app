import { Link } from 'react-router-dom';
import Board from '../../components/Board';
import { ButtonLink } from '../../ui/Button';
import { ToMove } from '../../ui/StepBar';
import type { NextAction } from '../../lib/todayApi';

export default function NextCard({ next }: { next: NextAction }) {
  const a = next.action;
  const button = a.external
    ? <a className="ui-btn main" href={a.to} target="_blank" rel="noreferrer">{a.label}</a>
    : <ButtonLink to={a.to}>{a.label}</ButtonLink>;

  const { preview, moments } = next;
  if (preview && moments) {
    const side = preview.fen.split(' ')[1] === 'b' ? 'black' : 'white';
    return (
      <section className="today-next with-board" aria-labelledby="today-next-title">
        <Link className="tn-position" to={a.to} tabIndex={-1} aria-hidden="true">
          <Board fen={preview.fen} orientation={side} coordinates={false} />
        </Link>
        <div className="tn-copy">
          <h2 id="today-next-title">Review your loss against {preview.opponent}</h2>
          <p className="ui-muted">{preview.timeClass}, {preview.when}</p>
          <p>{moments.verified ? '' : 'About '}{moments.count} {moments.count === 1 ? 'moment' : 'moments'} to look at, {moments.minutes} minutes or so. The first is move {preview.move}.</p>
          <p><ToMove side={side} you /></p>
          <div className="ui-row">{button}</div>
          {moments.others > 0 && <p><Link to="/games?result=loss&reviewed=0">{moments.others} more {moments.others === 1 ? 'loss' : 'losses'} to review</Link></p>}
        </div>
      </section>
    );
  }

  return (
    <section className="today-next" aria-labelledby="today-next-title">
      <h2 id="today-next-title">{next.title}</h2>
      {next.detail && <p>{next.detail}</p>}
      {next.progress && next.progress.total > 0 && (
        <progress value={next.progress.done} max={next.progress.total} aria-label={`${next.progress.done} of ${next.progress.total} analysed`} />
      )}
      <div className="ui-row">{button}</div>
    </section>
  );
}
