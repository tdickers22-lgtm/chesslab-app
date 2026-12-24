import { useEffect, useState } from 'react';
import './ui.css';

export function Clock({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return <span className="ui-muted mono">{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>;
}
export default Clock;
