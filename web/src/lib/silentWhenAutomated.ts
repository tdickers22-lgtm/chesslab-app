export function silence(nav: Pick<Navigator, 'webdriver'>, synth: SpeechSynthesis | undefined): boolean {
  if (!nav.webdriver || !synth || Object.hasOwn(synth, 'speak')) return false;
  const waiting = new Set<ReturnType<typeof setTimeout>>();
  synth.speak = (u) => {
    const t = setTimeout(() => { waiting.delete(t); u.dispatchEvent(new Event('start')); u.dispatchEvent(new Event('end')); }, 50);
    waiting.add(t);
  };
  synth.cancel = () => { waiting.forEach(clearTimeout); waiting.clear(); };
  return true;
}

if (typeof window !== 'undefined') silence(navigator, window.speechSynthesis);
