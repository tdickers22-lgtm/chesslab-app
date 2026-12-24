import './lib/silentWhenAutomated';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './tokens.css';
import './styles.css';
import App from './App';
import { applySettings, startPrefs } from './lib/settings';
import { startOutbox } from './trainer/browser';
import { startStudyTracking, httpStudyTransport } from './lib/studyTracker';

let checkingBuild = false;
window.addEventListener('vite:preloadError', async () => {
  if (checkingBuild) return;
  checkingBuild = true;
  try {
    const entry = 'script[type="module"][src^="/assets/"]';
    const running = document.querySelector(entry)?.getAttribute('src');
    if (!running) return;
    const response = await fetch('/index.html', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    if (!response.ok) return;
    const html = new DOMParser().parseFromString(await response.text(), 'text/html');
    const current = html.querySelector(entry)?.getAttribute('src');
    if (current && current !== running) location.reload();
  } catch {  }
  finally { checkingBuild = false; }
});

applySettings();
void startPrefs();
startOutbox();

startStudyTracking({ transport: httpStudyTransport() });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
