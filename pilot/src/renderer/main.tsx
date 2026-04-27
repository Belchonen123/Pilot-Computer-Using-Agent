import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import './index.css';
import { rlog } from './logger';

rlog.info('ui', 'renderer bundle loaded');

const root = document.getElementById('root');
if (root == null) {
  throw new Error('Missing #root');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
);
