import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { ensureExerciseLibrary } from '../services/library';
import { ToastHost } from './kit';
import { TodayScreen } from './screens/Today';
import { TrainScreen } from './screens/Train';
import { EatScreen } from './screens/Eat';
import { PrepScreen } from './screens/Prep';
import { BodyScreen } from './screens/Body';

export type Tab = 'today' | 'train' | 'eat' | 'prep' | 'body';
const TABS: Array<{ id: Tab; label: string; ico: string }> = [
  { id: 'today', label: 'Today', ico: '◎' },
  { id: 'train', label: 'Train', ico: '⚒' },
  { id: 'eat', label: 'Eat', ico: '◔' },
  { id: 'prep', label: 'Prep', ico: '▤' },
  { id: 'body', label: 'Body', ico: '♡' },
];

function readHash(): { tab: Tab; sub: string } {
  const [t, ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  const tab = (TABS.some((x) => x.id === t) ? t : 'today') as Tab;
  return { tab, sub: rest.join('/') };
}

export function go(tab: Tab, sub = '') {
  location.hash = `#/${tab}${sub ? `/${sub}` : ''}`;
}

export function App() {
  const [route, setRoute] = useState(readHash());
  useEffect(() => {
    const on = () => { setRoute(readHash()); window.scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  useEffect(() => { ensureExerciseLibrary().catch(console.error); }, []);
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW();

  return (
    <ToastHost>
      <div className="app">
        {needRefresh && (
          <div className="card row between">
            <span className="small">A new version is ready.</span>
            <button className="small primary" onClick={() => updateServiceWorker(true)}>Update</button>
          </div>
        )}
        {route.tab === 'today' && <TodayScreen />}
        {route.tab === 'train' && <TrainScreen sub={route.sub} />}
        {route.tab === 'eat' && <EatScreen sub={route.sub} />}
        {route.tab === 'prep' && <PrepScreen sub={route.sub} />}
        {route.tab === 'body' && <BodyScreen sub={route.sub} />}
      </div>
      <nav className="tabbar">
        <div className="inner">
          {TABS.map((t) => (
            <button key={t.id} className={route.tab === t.id ? 'on' : ''} onClick={() => go(t.id)} aria-current={route.tab === t.id}>
              <span className="ico" aria-hidden>{t.ico}</span>{t.label}
            </button>
          ))}
        </div>
      </nav>
    </ToastHost>
  );
}
