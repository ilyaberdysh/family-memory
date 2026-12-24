import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ShareApp } from './components/ShareApp';
import './styles.css';

const shareToken = /^\/share\/([A-Za-z0-9_-]{43})\/?$/.exec(window.location.pathname)?.[1];

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {shareToken ? <ShareApp token={shareToken} /> : <App />}
  </StrictMode>,
);
