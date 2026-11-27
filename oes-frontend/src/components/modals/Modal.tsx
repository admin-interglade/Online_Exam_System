import { type ReactNode, type RefObject, useId } from 'react';

import { type Size } from '@/types/ui';
import { cn } from '@/utils/class-names';

import { DialogHeader } from './DialogHeader';
import { DialogShell } from './DialogShell';

import styles from './Modal.module.css';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  size?: Size;
  /** Action buttons, right-aligned. Put the primary action last. */
  footer?: ReactNode;
  closeOnOverlayClick?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  hideCloseButton?: boolean;
  /** Disables Escape/overlay/close-button dismissal, e.g. while an action is pending. */
  preventClose?: boolean;
  className?: string;
  children?: ReactNode;
}

/** Centered dialog with focus trap, Escape to close and focus return. */
export function Modal({
  open,
  onClose,
  title,
  description,
  size = 'md',
  footer,
  closeOnOverlayClick = true,
  initialFocusRef,
  hideCloseButton = false,
  preventClose = false,
  className,
  children,
}: ModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const requestClose = () => {
    if (!preventClose) onClose();
  };

  return (
    <DialogShell
      open={open}
      onClose={requestClose}
      closeOnOverlayClick={closeOnOverlayClick}
      initialFocusRef={initialFocusRef}
      labelledBy={titleId}
      describedBy={description ? descriptionId : undefined}
      rootClassName={styles.root}
      panelClassName={cn(styles.panel, styles[size], className)}
    >
      <DialogHeader
        titleId={titleId}
        title={title}
        descriptionId={descriptionId}
        description={description}
        onClose={requestClose}
        hideCloseButton={hideCloseButton}
        closeDisabled={preventClose}
      />
      {children !== undefined && <div className={styles.body}>{children}</div>}
      {footer && <footer className={styles.footer}>{footer}</footer>}
    </DialogShell>
  );
}
