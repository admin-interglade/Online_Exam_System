import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

import { type SessionEndReason, type SessionStatus, type SessionUser } from '@/types/auth';

export interface AuthState {
  status: SessionStatus;
  user: SessionUser | null;
  /** Why the last authenticated session ended, for the login page message. */
  endReason: SessionEndReason | null;
}

const initialState: AuthState = {
  status: 'unknown',
  user: null,
  endReason: null,
};

/**
 * Session state. Holds only the non-secret user profile and session policy used to drive the
 * UI; credentials live in HttpOnly cookies and are never visible to JavaScript.
 */
export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    sessionEstablished(state, action: PayloadAction<SessionUser>) {
      state.status = 'authenticated';
      state.user = action.payload;
      state.endReason = null;
    },
    /**
     * A token refresh or session check confirmed the session. Ignored unless still signed in,
     * so a late answer can never sign back in a user who has just signed out.
     */
    sessionRefreshed(state, action: PayloadAction<SessionUser>) {
      if (state.status !== 'authenticated') return;
      state.user = action.payload;
    },
    /** Signed out (or never signed in). `reason` is set when an authenticated session ended. */
    sessionCleared(state, action: PayloadAction<SessionEndReason | undefined>) {
      const wasAuthenticated = state.status === 'authenticated';
      state.status = 'unauthenticated';
      state.user = null;
      state.endReason = wasAuthenticated ? (action.payload ?? null) : null;
    },
    /** A previously authenticated session was ended by the server or by inactivity. */
    sessionExpired(state, action: PayloadAction<'expired' | 'idle' | undefined>) {
      if (state.status !== 'authenticated') return;
      state.status = 'expired';
      state.user = null;
      state.endReason = action.payload ?? 'expired';
    },
  },
  selectors: {
    selectSessionStatus: (state) => state.status,
    selectCurrentUser: (state) => state.user,
    selectSessionPolicy: (state) => state.user?.session ?? null,
    selectSessionEndReason: (state) => state.endReason,
    selectIsAuthenticated: (state) => state.status === 'authenticated',
  },
});

export const { sessionEstablished, sessionRefreshed, sessionCleared, sessionExpired } =
  authSlice.actions;
export const {
  selectSessionStatus,
  selectCurrentUser,
  selectSessionPolicy,
  selectSessionEndReason,
  selectIsAuthenticated,
} = authSlice.selectors;
