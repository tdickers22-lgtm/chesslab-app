import { forVoice } from '../../../../shared/speech';

const GOOD = ['Samantha', 'Daniel', 'Karen', 'Moira', 'Alex', 'Tessa', 'Rishi', 'Google US English', 'Google UK English Female', 'Google UK English Male', 'Ava', 'Allison', 'Tom', 'Serena', 'Kate', 'Oliver', 'Microsoft Aria', 'Microsoft Guy'];
export interface Voice { name: string; lang: string }

const plain = (name: string) => name.replace(/\s*\(.*\)$/, '').replace(/\s*-.*$/, '').trim();
const quality = (name: string) => (/premium/i.test(name) ? 0 : /enhanced|natural/i.test(name) ? 1 : 2);
export function goodVoices<V extends Voice>(all: readonly V[], n = 3): V[] {
  const en = all.filter((v) => /^en\b/i.test(v.lang)), known = en.filter((v) => GOOD.some((g) => plain(v.name) === g));
  known.sort((a, b) => quality(a.name) - quality(b.name) || GOOD.indexOf(plain(a.name)) - GOOD.indexOf(plain(b.name)));
  const out: V[] = [];
  for (const v of known) if (out.length < n && !out.some((o) => plain(o.name) === plain(v.name))) out.push(v);
  return out.length ? out : en.slice(0, 1);
}

const KEY = 'blind.voice', RATE = 'blind.rate';
const get = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {  } };
export const voiceName = () => get(KEY);
export const setVoiceName = (v: string) => put(KEY, v);
export const rate = () => Math.min(1.3, Math.max(0.7, Number(get(RATE)) || 1));
export const setRate = (v: number) => put(RATE, String(v));

const synth = (): SpeechSynthesis | null => (typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null);
export const voices = (): SpeechSynthesisVoice[] => goodVoices(synth()?.getVoices() ?? []);
export function onVoices(fn: () => void): () => void { const s = synth(); s?.addEventListener('voiceschanged', fn); return () => s?.removeEventListener('voiceschanged', fn); }
export const hush = (): void => { synth()?.cancel(); };
export function speak(text: string): void {
  const s = synth();
  if (!s || !text) return;
  try {
    const u = new SpeechSynthesisUtterance(forVoice(text)), all = voices();
    const v = all.find((x) => x.name === voiceName()) ?? all[0];
    if (v) u.voice = v;
    u.rate = rate();
    s.speak(u);
  } catch {  }
}
