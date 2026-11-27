import { createSlice, nanoid, type PayloadAction } from '@reduxjs/toolkit';

import { TOAST_MAX_VISIBLE } from '@/constants/ui';
import { type Status } from '@/types/ui';

export interface Notification {
  id: string;
  status: Status;
  message: string;
  title?: string;
  /**
   * Notifications with the same key are shown once while one is visible, so ten failed
   * requests for the same reason produce a single toast.
   */
  dedupeKey?: string;
}

export type NotificationInput = Omit<Notification, 'id'>;

interface NotificationsState {
  items: Notification[];
}

const initialState: NotificationsState = { items: [] };

export const notificationsSlice = createSlice({
  name: 'notifications',
  initialState,
  reducers: {
    notificationAdded: {
      reducer(state, action: PayloadAction<Notification>) {
        const { dedupeKey } = action.payload;
        if (dedupeKey && state.items.some((item) => item.dedupeKey === dedupeKey)) return;
        state.items.push(action.payload);
        if (state.items.length > TOAST_MAX_VISIBLE) state.items.shift();
      },
      prepare(input: NotificationInput) {
        return { payload: { ...input, id: nanoid() } };
      },
    },
    notificationDismissed(state, action: PayloadAction<string>) {
      state.items = state.items.filter((item) => item.id !== action.payload);
    },
    notificationsCleared(state) {
      state.items = [];
    },
  },
  selectors: {
    selectNotifications: (state) => state.items,
  },
});

export const { notificationAdded, notificationDismissed, notificationsCleared } =
  notificationsSlice.actions;
export const { selectNotifications } = notificationsSlice.selectors;
