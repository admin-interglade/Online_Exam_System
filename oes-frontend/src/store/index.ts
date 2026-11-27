import { combineSlices, configureStore } from '@reduxjs/toolkit';

import { STORAGE_KEYS } from '@/constants/storage-keys';

import { authSlice } from './slices/auth-slice';
import { notificationsSlice } from './slices/notifications-slice';
import { uiSlice } from './slices/ui-slice';

/**
 * Global client state only: session, notifications and app-shell UI. Server data belongs in
 * React Query, not Redux. Feature slices can be injected lazily with
 * `rootReducer.inject(featureSlice)` so features never edit this file.
 */
export const rootReducer = combineSlices(authSlice, notificationsSlice, uiSlice);

export function createAppStore() {
  const store = configureStore({ reducer: rootReducer });

  let lastCollapsed = store.getState().ui.sidebarCollapsed;
  store.subscribe(() => {
    const { sidebarCollapsed } = store.getState().ui;
    if (sidebarCollapsed === lastCollapsed) return;
    lastCollapsed = sidebarCollapsed;
    try {
      window.localStorage.setItem(STORAGE_KEYS.SIDEBAR_COLLAPSED, String(sidebarCollapsed));
    } catch {
      // Persisting a layout preference is best-effort; the in-memory state still applies.
    }
  });

  return store;
}

export const store = createAppStore();

export type AppStore = ReturnType<typeof createAppStore>;
export type RootState = ReturnType<typeof rootReducer>;
export type AppDispatch = AppStore['dispatch'];
