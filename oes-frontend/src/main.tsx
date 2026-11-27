import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from '@/app/App';
import { AppProviders } from '@/app/providers/AppProviders';

import '@/styles/global.css';

import '@fontsource-variable/inter';

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found in index.html.');

createRoot(container).render(
  <StrictMode>
    <AppProviders>
      <App />
    </AppProviders>
  </StrictMode>,
);
