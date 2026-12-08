import { StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import './styles/base.css';
import './styles/library.css';
import './styles/overlays.css';
import './styles/player.css';
import './styles/now-playing.css';
import './styles/responsive.css';
import App from './App';

const root = createRoot(document.body);

flushSync(() =>
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
