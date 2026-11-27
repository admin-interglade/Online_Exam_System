import { createSlice } from '@reduxjs/toolkit';

import { STORAGE_KEYS } from '@/constants/storage-keys';

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEYS.SIDEBAR_COLLAPSED) === 'true';
  } catch {
    // Storage can be unavailable (privacy mode); fall back to the default layout.
    return false;
  }
}

interface UiState {
  sidebarCollapsed: boolean;
}

const initialState: UiState = {
  sidebarCollapsed: readSidebarCollapsed(),
};

/** App-shell UI state shared across layouts. Feature UI state belongs in the feature. */
export const uiSlice = createSlice({
  name: 'ui',
  initialState,
  reducers: {
    sidebarToggled(state) {
      state.sidebarCollapsed = !state.sidebarCollapsed;
    },
  },
  selectors: {
    selectSidebarCollapsed: (state) => state.sidebarCollapsed,
  },
});

export const { sidebarToggled } = uiSlice.actions;
export const { selectSidebarCollapsed } = uiSlice.selectors;
