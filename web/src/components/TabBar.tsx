import { Link, useLocation } from 'react-router-dom';
import { NAV_HUBS, hubOf } from '../../../shared/routes';
import { Icon } from './icons';

export default function TabBar() {
  const at = hubOf(useLocation().pathname);
  return (
    <nav className="tabbar" aria-label="Main">
      {NAV_HUBS.map((h) => (
        <Link key={h.id} to={h.home} className={at === h.id ? 'on' : ''} aria-current={at === h.id ? 'page' : undefined}>
          <Icon id={h.id} />
          <span>{h.label}</span>
        </Link>
      ))}
    </nav>
  );
}
