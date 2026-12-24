import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { hubById, routeFor, trailFor } from '../../../shared/routes';
import type { PrefSection } from '../../../shared/prefs';
import { setBarSlot, useBar } from '../ui/Page';
import { GearSheet } from '../ui/GearSheet';
import { Icon } from './icons';

export default function TopBar({ phone, onSearch }: { phone: boolean; onSearch: () => void }) {
  const { pathname } = useLocation();
  const bar = useBar();
  const [gear, setGear] = useState(false);
  useEffect(() => { setGear(false); }, [pathname]);
  const route = routeFor(pathname);
  const trail = trailFor(pathname);
  const title = bar.title ?? trail?.label ?? trail?.hub.label ?? 'No page here';
  const name = typeof title === 'string' ? title : trail?.label ?? '';
  useEffect(() => { document.title = name && name !== 'ChessLab' ? `${name} | ChessLab` : 'ChessLab'; }, [name]);
  const sections: PrefSection[] = [...(route?.gear ?? []), ...(route?.board ? ['board' as const] : [])];
  return (
    <header className="topbar">
      <div className="trail">
        {trail && (trail.label || bar.title) && <><Link to={trail.hub.home}>{trail.hub.label}</Link><span className="slash" aria-hidden="true">/</span></>}
        <h1>{title}</h1>
        {bar.aside && <span className="aside">{bar.aside}</span>}
      </div>
      <div className="bar-slot" ref={setBarSlot} />
      {phone && <button type="button" className="icon-btn" onClick={onSearch} aria-label="Search"><Icon id="search" /></button>}
      {route?.hub === 'settings' ? null : sections.length > 0
        ? <button type="button" className="icon-btn" onClick={() => setGear(true)} aria-label="Settings for this page" title="Settings for this page"><Icon id="settings" /></button>
        : <Link className="icon-btn" to={hubById('settings').home} aria-label="Settings" title="Settings"><Icon id="settings" /></Link>}
      {gear && <GearSheet sections={sections} onClose={() => setGear(false)} />}
    </header>
  );
}
