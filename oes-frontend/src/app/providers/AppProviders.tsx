import { type ReactNode } from 'react';
import { Provider as ReduxProvider } from 'react-redux';
import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';

import { env } from '@/app/configuration/env';
import { ThemeProvider } from '@/context/ThemeProvider';
import { store } from '@/store';

import { queryClient } from './app-services';
import { SessionBootstrap } from './SessionBootstrap';
import { ToastViewport } from './ToastViewport';

/** Every global provider, in dependency order. The router renders inside this. */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ReduxProvider store={store}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <SessionBootstrap>{children}</SessionBootstrap>
          <ToastViewport />
        </ThemeProvider>
        {env.isDevelopment && <ReactQueryDevtools initialIsOpen={false} />}
      </QueryClientProvider>
    </ReduxProvider>
  );
}
