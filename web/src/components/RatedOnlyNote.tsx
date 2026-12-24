import { Link } from 'react-router-dom';
import { useNet } from './NetStatus';

export default function RatedOnlyNote() {
  if (!useNet().sync?.ratedOnlyNews) return null;
  return (
    <p className="ui-note">
      Now counts rated games only. Your games against <Link to="/games?kind=friends">friends</Link> and <Link to="/games?kind=bots">bots</Link> are still in My games.
    </p>
  );
}
