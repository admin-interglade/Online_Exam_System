import { useMemo } from 'react';

import { normalizeApiError } from '@/services/api/api-error';
import { useAppDispatch } from '@/store/hooks';
import { notificationAdded, type NotificationInput } from '@/store/slices/notifications-slice';
import { type Status } from '@/types/ui';

type NotifyOptions = Pick<NotificationInput, 'title' | 'dedupeKey'>;
type NotifyFn = (message: string, options?: NotifyOptions) => void;

export interface Notify {
  success: NotifyFn;
  error: NotifyFn;
  warning: NotifyFn;
  info: NotifyFn;
  /** Shows the safe, user-facing message for any thrown error, deduplicated by kind. */
  apiError: (error: unknown) => void;
}

/**
 * The single way to raise a toast from React code. Never use window.alert().
 * @example const notify = useNotify(); notify.success('Changes saved');
 */
export function useNotify(): Notify {
  const dispatch = useAppDispatch();
  return useMemo(() => {
    const make =
      (status: Status): NotifyFn =>
      (message, options) => {
        dispatch(notificationAdded({ status, message, ...options }));
      };
    return {
      success: make('success'),
      error: make('error'),
      warning: make('warning'),
      info: make('info'),
      apiError: (error) => {
        const apiError = normalizeApiError(error);
        dispatch(
          notificationAdded({
            status: 'error',
            message: apiError.userMessage,
            dedupeKey: `api:${apiError.kind}`,
          }),
        );
      },
    };
  }, [dispatch]);
}
