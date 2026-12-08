import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/base.css';
import './styles/library.css';
import './styles/player.css';
import './styles/responsive.css';
import App from './App';

createRoot(document.body).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
