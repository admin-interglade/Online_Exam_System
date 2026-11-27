import { type ReactNode, type RefObject, useId } from 'react';

import { cn } from '@/utils/class-names';

import { DialogHeader } from './DialogHeader';
import { DialogShell } from './DialogShell';

import styles from './Drawer.module.css';

export type DrawerSide = 'start' | 'end';

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  /** Edge the drawer slides in from; logical so it flips in RTL. */
  side?: DrawerSide;
  footer?: ReactNode;
  closeOnOverlayClick?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  hideCloseButton?: boolean;
  preventClose?: boolean;
  className?: string;
  children?: ReactNode;
}

/** Side panel dialog. Same accessibility behaviour as Modal; full width on mobile. */
export function Drawer({
  open,
  onClose,
  title,
  description,
  side = 'end',
  footer,
  closeOnOverlayClick = true,
  initialFocusRef,
  hideCloseButton = false,
  preventClose = false,
  className,
  children,
}: DrawerProps) {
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
      rootClassName={cn(styles.root, styles[side])}
      panelClassName={cn(styles.panel, className)}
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
