import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

import { type SessionStatus, type SessionUser } from '@/types/auth';

export interface AuthState {
  status: SessionStatus;
  user: SessionUser | null;
}

const initialState: AuthState = {
  status: 'unknown',
  user: null,
};

/**
 * Session state. Holds only the non-secret user profile used to drive the UI; credentials
 * live in the HttpOnly cookie and are never visible to JavaScript.
 */
export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    sessionEstablished(state, action: PayloadAction<SessionUser>) {
      state.status = 'authenticated';
      state.user = action.payload;
    },
    sessionCleared(state) {
      state.status = 'unauthenticated';
      state.user = null;
    },
    /** A previously authenticated session was rejected by the API (401). */
    sessionExpired(state) {
      if (state.status !== 'authenticated') return;
      state.status = 'expired';
      state.user = null;
    },
  },
  selectors: {
    selectSessionStatus: (state) => state.status,
    selectCurrentUser: (state) => state.user,
    selectIsAuthenticated: (state) => state.status === 'authenticated',
  },
});

export const { sessionEstablished, sessionCleared, sessionExpired } = authSlice.actions;
export const { selectSessionStatus, selectCurrentUser, selectIsAuthenticated } =
  authSlice.selectors;
