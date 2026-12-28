import React, { useSyncExternalStore } from 'react';
import ReactDOM from 'react-dom/client';

import { SETUP_HASH } from '@/lib/profile/openSetup';
import { Setup } from '@/lib/ui/profile/Setup';
import App from './App.tsx';

import './style.css';

function Page() {
  const hash = useSyncExternalStore(
    (changed) => {
      window.addEventListener('hashchange', changed);
      return () => window.removeEventListener('hashchange', changed);
    },
    () => location.hash,
  );
  return hash === SETUP_HASH ? <Setup /> : <App />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Page />
  </React.StrictMode>,
);
