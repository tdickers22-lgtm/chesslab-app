import { Link, useLocation } from 'react-router-dom';
import { NAV_HUBS, hubById, hubOf } from '../../../shared/routes';
import NetStatus from './NetStatus';
import { Icon } from './icons';

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export default function Sidebar({ onSearch }: { onSearch: () => void }) {
  const at = hubOf(useLocation().pathname);
  const settings = hubById('settings');
  return (
    <nav className="sidebar" aria-label="Main">
      <Link className="wordmark" to="/" aria-label="ChessLab, go to Today">ChessLab</Link>
      <button type="button" className="side-search" onClick={onSearch}>
        <Icon id="search" size={16} />Search<kbd className="keys">{MAC ? '\u2318K' : 'Ctrl K'}</kbd>
      </button>
      <div className="side-links">
        {NAV_HUBS.map((h) => (
          <Link key={h.id} to={h.home} className={`side-link${at === h.id ? ' on' : ''}`} aria-current={at === h.id ? 'page' : undefined}>
            <Icon id={h.id} size={18} />{h.label}
          </Link>
        ))}
      </div>
      <div className="side-foot">
        <NetStatus />
        <Link to={settings.home} className={`side-link${at === 'settings' ? ' on' : ''}`} aria-current={at === 'settings' ? 'page' : undefined}>
          <Icon id="settings" size={18} />{settings.label}
        </Link>
      </div>
    </nav>
  );
}
