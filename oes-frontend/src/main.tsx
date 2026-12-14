import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from '@/app/App';
import { AppProviders } from '@/app/providers/AppProviders';
import { AppErrorBoundary, initErrorTracking } from '@/error-tracking';

import '@/styles/global.css';

import '@fontsource-variable/inter';

// Error tracking is optional: a failure to start it must never stop the application.
try {
  initErrorTracking();
} catch {
  // Ignored on purpose.
}

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found in index.html.');

createRoot(container).render(
  <StrictMode>
    <AppErrorBoundary scope="root">
      <AppProviders>
        <App />
      </AppProviders>
    </AppErrorBoundary>
  </StrictMode>,
);
