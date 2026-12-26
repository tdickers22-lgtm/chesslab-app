import { useEffect, useState } from 'react';
import { SITE } from '../../../shared/where';

interface OnSite { forgets: boolean }
const now = (): OnSite | undefined => (typeof window === 'undefined' ? undefined : (window as { chesslabSite?: OnSite }).chesslabSite);

export function safariForgets(ua: string, standalone: boolean): boolean {
  const ios = /iPhone|iPad|iPod/.test(ua);
  return !standalone && (ios || (/Safari\//.test(ua) && /Version\//.test(ua) && !/Chrome|Chromium|Android/.test(ua)));
}
const phone = () => /iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export type KeepNote = 'private' | 'safari-phone' | 'safari-mac' | null;
export const KEEP_TEXT: Record<Exclude<KeepNote, null>, string> = {
  private: 'This is a private window. ChessLab works here, but everything is gone when you close it.',
  'safari-phone': 'Safari can clear a website you have not opened for a week. To keep ChessLab for good, press Share, then Add to Home Screen, and start from there.',
  'safari-mac': 'Safari can clear a website you have not opened for a week. To keep ChessLab for good, choose File, then Add to Dock, and start from there.',
};

export function useKeepNote(): KeepNote {
  const [forgets, setForgets] = useState(() => !!now()?.forgets);
  useEffect(() => {
    if (!SITE) return;
    const on = () => setForgets(!!now()?.forgets);
    on(); window.addEventListener('chesslab-site', on);
    return () => window.removeEventListener('chesslab-site', on);
  }, []);
  if (!SITE) return null;
  if (forgets) return 'private';
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  return safariForgets(navigator.userAgent, standalone) ? (phone() ? 'safari-phone' : 'safari-mac') : null;
}

export function keepData(): void { if (SITE) void navigator.storage?.persist?.().catch(() => {  }); }
