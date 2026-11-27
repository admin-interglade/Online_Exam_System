import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { Toast } from '@/components/feedback/Toast';
import { TOAST_AUTO_DISMISS_MS } from '@/constants/ui';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import {
  type Notification,
  notificationDismissed,
  selectNotifications,
} from '@/store/slices/notifications-slice';

import styles from './ToastViewport.module.css';

function TimedToast({ notification }: { notification: Notification }) {
  const dispatch = useAppDispatch();
  const [paused, setPaused] = useState(false);
  // Errors persist until the user closes them; everything else auto-dismisses.
  const autoDismiss = notification.status !== 'error';

  useEffect(() => {
    if (!autoDismiss || paused) return undefined;
    const id = window.setTimeout(() => {
      dispatch(notificationDismissed(notification.id));
    }, TOAST_AUTO_DISMISS_MS);
    return () => {
      window.clearTimeout(id);
    };
  }, [autoDismiss, paused, dispatch, notification.id]);

  return (
    // Hover/focus pauses the timer so users have time to read (WCAG 2.2.1).
    <li
      className={styles.item}
      onMouseEnter={() => {
        setPaused(true);
      }}
      onMouseLeave={() => {
        setPaused(false);
      }}
      onFocus={() => {
        setPaused(true);
      }}
      onBlur={() => {
        setPaused(false);
      }}
    >
      <Toast
        id={notification.id}
        status={notification.status}
        title={notification.title}
        message={notification.message}
        onDismiss={(id) => dispatch(notificationDismissed(id))}
      />
    </li>
  );
}

/**
 * Renders the global notification stack. Mounted once in AppProviders. Errors go to an
 * assertive live region, everything else to a polite one; both regions are always present
 * so screen readers reliably announce insertions.
 */
export function ToastViewport() {
  const notifications = useAppSelector(selectNotifications);
  const errors = notifications.filter((item) => item.status === 'error');
  const others = notifications.filter((item) => item.status !== 'error');

  return createPortal(
    <section className={styles.viewport} aria-label="Notifications">
      <ol className={styles.list} aria-live="assertive" aria-relevant="additions">
        {errors.map((item) => (
          <TimedToast key={item.id} notification={item} />
        ))}
      </ol>
      <ol className={styles.list} aria-live="polite" aria-relevant="additions">
        {others.map((item) => (
          <TimedToast key={item.id} notification={item} />
        ))}
      </ol>
    </section>,
    document.body,
  );
}
