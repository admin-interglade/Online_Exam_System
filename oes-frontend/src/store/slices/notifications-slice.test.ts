import { TOAST_MAX_VISIBLE } from '@/constants/ui';

import {
  notificationAdded,
  notificationDismissed,
  notificationsSlice,
} from './notifications-slice';

const reducer = notificationsSlice.reducer;

describe('notificationsSlice', () => {
  it('deduplicates notifications sharing a dedupeKey while one is visible', () => {
    let state = reducer(
      undefined,
      notificationAdded({ status: 'error', message: 'A', dedupeKey: 'k' }),
    );
    state = reducer(state, notificationAdded({ status: 'error', message: 'A', dedupeKey: 'k' }));
    expect(state.items).toHaveLength(1);

    const firstId = state.items[0]!.id;
    state = reducer(state, notificationDismissed(firstId));
    state = reducer(state, notificationAdded({ status: 'error', message: 'A', dedupeKey: 'k' }));
    expect(state.items).toHaveLength(1);
    expect(state.items[0]!.id).not.toBe(firstId);
  });

  it('keeps at most TOAST_MAX_VISIBLE items, dropping the oldest', () => {
    let state = reducer(undefined, { type: 'init' });
    for (let index = 0; index <= TOAST_MAX_VISIBLE; index += 1) {
      state = reducer(state, notificationAdded({ status: 'info', message: `m${index}` }));
    }
    expect(state.items).toHaveLength(TOAST_MAX_VISIBLE);
    expect(state.items[0]!.message).toBe('m1');
  });
});
