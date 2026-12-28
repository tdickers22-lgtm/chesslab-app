import edition from '../../../shared/edition.json';
import { countUrl, due, readCounted, type CountPlace } from '../../../shared/counts';
import { SITE } from '../../../shared/where';
import { prefs } from './settings';

const KEY = 'chesslab.counted';
interface Here { site: boolean; host: string; query: string; agent: string; robot: boolean; asksNot: boolean; forgets: boolean }

export function placeOf(h: Here): CountPlace | null {
  if (h.robot || h.asksNot || h.forgets || /[?&]test=1/.test(h.query)) return null;
  if (h.site) return h.host === 'tdickers22-lgtm.github.io' ? 'web' : null;
  return !/Electron\//.test(h.agent) ? null : /Windows/.test(h.agent) ? 'win' : /Macintosh/.test(h.agent) ? 'mac' : null;
}
const startedWith = typeof location === 'undefined' ? '' : location.search;
const here = (): Here => ({ site: SITE, host: location.hostname, query: startedWith, agent: navigator.userAgent, robot: navigator.webdriver,
  asksNot: (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true, forgets: !!(window as { chesslabSite?: { forgets?: boolean } }).chesslabSite?.forgets });

let user = false, busy = false;
async function count(): Promise<void> {
  if (busy || !(edition as { counts?: boolean }).counts || !prefs()['data.count']) return;
  const place = placeOf(here());
  if (!place) return;
  busy = true;
  try {
    const had = readCounted(localStorage.getItem(KEY));
    for (const [e, day] of due(had, Date.now(), user)) {

      had[e] = day; localStorage.setItem(KEY, JSON.stringify(had));
      try { await fetch(countUrl(place, e), { mode: 'no-cors', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }); }
      catch { delete had[e]; localStorage.setItem(KEY, JSON.stringify(had)); break; }
    }
  } catch {  } finally { busy = false; }
}

let listening = false;

export function countUser(named: boolean): void {
  user = named;
  if (!listening && typeof document !== 'undefined') { listening = true; document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void count(); }); }
  void count();
}
