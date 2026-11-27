import { type ReactNode } from 'react';
import { X } from 'lucide-react';

import { IconButton } from '@/components/buttons/IconButton';

import styles from './DialogHeader.module.css';

export interface DialogHeaderProps {
  titleId: string;
  title: ReactNode;
  descriptionId?: string | undefined;
  description?: ReactNode;
  onClose: () => void;
  hideCloseButton?: boolean;
  closeDisabled?: boolean;
}

/** Title, optional description and close button shared by Modal and Drawer. */
export function DialogHeader({
  titleId,
  title,
  descriptionId,
  description,
  onClose,
  hideCloseButton = false,
  closeDisabled = false,
}: DialogHeaderProps) {
  return (
    <header className={styles.header}>
      <div className={styles.text}>
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        {description && (
          <p id={descriptionId} className={styles.description}>
            {description}
          </p>
        )}
      </div>
      {!hideCloseButton && (
        <IconButton
          aria-label="Close dialog"
          icon={<X aria-hidden="true" />}
          size="sm"
          onClick={onClose}
          disabled={closeDisabled}
        />
      )}
    </header>
  );
}
