import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import { ReplayApp } from './replay/ReplayApp';
import { readReplayRequest } from './replay/replay-request';
import './index.css';
import { rlog } from './logger';

rlog.info('ui', 'renderer bundle loaded');

const root = document.getElementById('root');
if (root == null) {
  throw new Error('Missing #root');
}

// The replay demo only opens where the real bridge is absent (a plain browser tab),
// so it can never stand in front of the live agent inside the desktop app.
const replayRequest =
  window.pilot == null ? readReplayRequest(window.location.search) : null;

createRoot(root).render(
  <StrictMode>
    {replayRequest != null ? <ReplayApp request={replayRequest} /> : <App />}
  </StrictMode>
);
