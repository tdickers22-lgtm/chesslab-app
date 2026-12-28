import { Routes, Route, useLocation, useNavigationType } from 'react-router-dom';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type LazyExoticComponent } from 'react';
import ErrorBoundary from './components/ErrorBoundary';
import NetStatus from './components/NetStatus';
import Redirect from './components/Redirect';
import SearchDialog from './components/SearchDialog';
import Sidebar from './components/Sidebar';
import TabBar from './components/TabBar';
import TopBar from './components/TopBar';
import { LEGACY_REDIRECTS, ROUTES, type ComponentKey } from '../../shared/routes';
import { countUser } from './lib/count';
import { studyRoute } from './lib/studyTracker';
import { goToPlace, keepPlace, placeFor } from './lib/scrollMemory';
import { usePrefs } from './lib/settings';
import { usePhone } from './lib/usePhone';
import { loadPlayer, usePlayer } from './lib/player';
import { Spinner } from './ui/Spinner';
import { ToastHost } from './ui/Toast';
import './ui/ui.css';

const PAGES: Record<ComponentKey, LazyExoticComponent<ComponentType>> = {
  Today: lazy(() => import('./pages/Today')),
  Games: lazy(() => import('./pages/Games')),
  GameReview: lazy(() => import('./pages/GameReview')),
  Board: lazy(() => import('./pages/Analysis')),
  Train: lazy(() => import('./pages/Train')),
  Puzzles: lazy(() => import('./pages/puzzles/Puzzles')),
  BuildSet: lazy(() => import('./pages/puzzles/BuildSet')),
  Rush: lazy(() => import('./pages/puzzles/Rush')),
  Drill: lazy(() => import('./pages/puzzles/Mistakes')),
  Chances: lazy(() => import('./pages/puzzles/Chances')),
  Defend: lazy(() => import('./pages/puzzles/Defend')),
  SafeCheck: lazy(() => import('./pages/puzzles/TwoMoves')),
  TacticOrNot: lazy(() => import('./pages/puzzles/Tactic')),
  DeepCalc: lazy(() => import('./pages/puzzles/Calculation')),
  Blindfold: lazy(() => import('./pages/puzzles/Blindfold')),
  RepeatSet: lazy(() => import('./pages/puzzles/Repeat')),
  GuessMove: lazy(() => import('./pages/puzzles/GuessMove')),
  Vision: lazy(() => import('./pages/Vision')),
  Endgames: lazy(() => import('./pages/endgames/Endgames')),
  Repertoire: lazy(() => import('./pages/Repertoire')),
  Play: lazy(() => import('./pages/Play')),
  Coach: lazy(() => import('./pages/Coach')),
  VoiceChess: lazy(() => import('./pages/vision/VoiceChess')),
  Learn: lazy(() => import('./pages/Learn')),
  CourseView: lazy(() => import('./pages/CourseView')),
  Books: lazy(() => import('./pages/Books')),
  Classics: lazy(() => import('./pages/Classics')),
  Progress: lazy(() => import('./pages/Progress')),
  Ratings: lazy(() => import('./pages/progress/Ratings')),
  Settings: lazy(() => import('./pages/Settings')),
  Users: lazy(() => import('./pages/settings/Users')),
};
const NotFound = lazy(() => import('./pages/NotFound'));
const Welcome = lazy(() => import('./pages/Welcome'));

export default function App() {

  const { pathname, search, key } = useLocation();
  const back = useNavigationType() === 'POP';
  const content = useRef<HTMLElement>(null);
  const [searching, setSearching] = useState(false);
  const openSearch = useCallback(() => setSearching(true), []);
  const closeSearch = useCallback(() => setSearching(false), []);

  const at = useRef(key);
  useLayoutEffect(() => { at.current = key; return goToPlace(content.current!, placeFor(key, back)); }, [pathname]);
  useEffect(() => { at.current = key; if (!back && content.current) keepPlace(key, content.current.scrollTop); }, [key, back]);
  useEffect(() => studyRoute(pathname, search), [pathname, search]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearching((o) => !o); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => { void Promise.allSettled([import('./pages/Today'), import('./pages/Games'), import('./pages/Train'), import('./pages/Play'), import('./pages/Learn'), import('./pages/Progress')]); }, []);
  const phone = usePhone();

  usePrefs();
  const player = usePlayer();
  useEffect(() => { loadPlayer().catch(() => {  }); }, []);
  useEffect(() => { if (player) countUser(!!player.name); }, [player]);
  if (player && !player.name) return <Suspense fallback={null}><Welcome /></Suspense>;
  return (
    <div className="app">
      {!phone && <Sidebar onSearch={openSearch} />}
      <div className="app-main">
        <TopBar phone={phone} onSearch={openSearch} />
        {phone && <NetStatus quiet />}
        <main className="content" ref={content} onScroll={(e) => { if (e.target === e.currentTarget) keepPlace(at.current, e.currentTarget.scrollTop); }}>
          <ErrorBoundary key={pathname}>
            <Suspense fallback={<div className="loading"><Spinner /></div>}>
              <Routes>
                {ROUTES.map((r) => {
                  const Page = PAGES[r.componentKey];
                  return <Route key={r.path} path={r.path} element={<Page />} />;
                })}

                {LEGACY_REDIRECTS.map((r) => (
                  <Route key={r.from} path={r.from} element={<Redirect to={r.to} />} />
                ))}
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      {phone && <TabBar />}

      {searching && <ErrorBoundary><SearchDialog onClose={closeSearch} /></ErrorBoundary>}
      <ToastHost />
    </div>
  );
}
