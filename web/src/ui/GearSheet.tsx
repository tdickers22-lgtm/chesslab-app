import { Link } from 'react-router-dom';
import { PREF_SECTIONS, prefsOf, type PrefSection } from '../../../shared/prefs';
import { PrefRow } from './PrefRow';
import { Sheet } from './Sheet';

export function GearSheet({ sections, onClose }: { sections: readonly PrefSection[]; onClose: () => void }) {
  const shown = PREF_SECTIONS.filter((s) => sections.includes(s.id) && prefsOf(s.id).length > 0).sort((a, b) => sections.indexOf(a.id) - sections.indexOf(b.id));
  const to = sections[0] ? `/settings#${sections[0]}` : '/settings';
  return (
    <Sheet open onClose={onClose} title="Settings for this page">
      {shown.map((s) => (
        <section key={s.id}>
          <h3>{s.label}</h3>
          {prefsOf(s.id).map((k) => <PrefRow key={k} k={k} />)}
        </section>
      ))}
      <p><Link to={to}>All settings</Link></p>
    </Sheet>
  );
}
