import { useId, type ReactNode } from 'react';
import { isVoiceElo, MAX_VOICE_ELO, MIN_VOICE_ELO } from '../../../shared/chess/voiceMoves';
import './voiceSetup.css';

const presets = [800, 1300, 1500, 2000];

export default function VoiceSetup({ rated, setRated, rating, elo, setElo, color, setColor, children, feedback, boardOnly }: {
  rated: boolean; setRated(rated: boolean): void; rating: number;
  elo: string; setElo(elo: string): void;
  color: 'w' | 'b'; setColor(color: 'w' | 'b'): void;
  boardOnly?: boolean;
  children: ReactNode; feedback?: ReactNode;
}) {
  const ratingId = useId();
  const valid = isVoiceElo(Number(elo));
  return <section className="vc-setup">
    <h2>New game</h2>
    {!boardOnly && <div className="vc-sides vc-mode" role="group" aria-label="Game mode">
      <button type="button" aria-pressed={rated} onClick={() => setRated(true)}>Rated</button>
      <button type="button" aria-pressed={!rated} onClick={() => setRated(false)}>Practice</button>
    </div>}
    <div className="vc-settings">
      {rated ? <div className="vc-setting vc-rating">
        <span>Blindfold rating</span>
        <strong>{rating.toLocaleString()}</strong>
        <p className="vc-hint">You’ll play a bot at your rating.</p>
      </div> : <div className="vc-setting">
        <label htmlFor={ratingId}>Stockfish rating</label>
        <input id={ratingId} type="number" inputMode="numeric" min={MIN_VOICE_ELO} max={MAX_VOICE_ELO}
          step={1} value={elo} aria-invalid={!!elo && !valid} aria-describedby={`${ratingId}-range`}
          onChange={event => setElo(event.target.value)} />
        <p id={`${ratingId}-range`} className={elo && !valid ? 'vc-invalid' : 'vc-hint'}>
          {elo && !valid ? 'Enter a whole number from 400 to 3,190.' : '400 to 3,190, about that strong'}
        </p>
        <div className="vc-presets" role="group" aria-label="Quick ratings">
          {presets.map(rating => <button key={rating} type="button" aria-pressed={Number(elo) === rating}
            onClick={() => setElo(String(rating))}>{rating}</button>)}
        </div>
      </div>}
      <div className="vc-setting">
        <span>Play as</span>
        <div className="vc-sides" role="group" aria-label="Play as">
          <button type="button" aria-pressed={color === 'w'} onClick={() => setColor('w')}>White</button>
          <button type="button" aria-pressed={color === 'b'} onClick={() => setColor('b')}>Black</button>
        </div>
      </div>
    </div>
    <div className="vc-start-actions">{children}</div>
    {feedback && <div className="vc-setup-feedback">{feedback}</div>}
  </section>;
}
