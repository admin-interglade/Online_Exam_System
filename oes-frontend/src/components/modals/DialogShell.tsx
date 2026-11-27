import { type ReactNode, type RefObject, useRef } from 'react';
import { createPortal } from 'react-dom';

import { useFocusTrap } from '@/hooks/use-focus-trap';
import { useScrollLock } from '@/hooks/use-scroll-lock';
import { cn } from '@/utils/class-names';

import styles from './DialogShell.module.css';

export interface DialogShellProps {
  open: boolean;
  onClose: () => void;
  closeOnOverlayClick?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  labelledBy: string;
  describedBy?: string | undefined;
  /** Positions the panel inside the fixed root (centered, start, end). */
  rootClassName?: string;
  panelClassName?: string;
  children: ReactNode;
}

/**
 * Internal building block shared by Modal and Drawer: portal, 50% overlay, focus trap,
 * Escape to close, focus return and scroll lock. Not exported from the barrel.
 */
export function DialogShell({
  open,
  onClose,
  closeOnOverlayClick = true,
  initialFocusRef,
  labelledBy,
  describedBy,
  rootClassName,
  panelClassName,
  children,
}: DialogShellProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, open, { initialFocusRef, onEscape: onClose });
  useScrollLock(open);

  if (!open) return null;

  return createPortal(
    <div className={cn(styles.root, rootClassName)}>
      {/* Pointer-only affordance; the keyboard equivalent is Escape, handled by the trap. */}
      <div
        className={styles.overlay}
        aria-hidden="true"
        onClick={closeOnOverlayClick ? onClose : undefined}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={cn(styles.panel, panelClassName)}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
