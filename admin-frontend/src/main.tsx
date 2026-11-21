import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import '../../frontend/src/styles/theme.css';
import '../../frontend/src/styles/legacy-theme.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
