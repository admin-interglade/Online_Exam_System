import { type ReactNode } from 'react';
import { X } from 'lucide-react';

import { type Tone } from '@/types/ui';
import { cn } from '@/utils/class-names';

import styles from './Tag.module.css';

export interface TagProps {
  label: string;
  tone?: Tone;
  icon?: ReactNode;
  /** When provided, renders an accessible remove button. */
  onRemove?: () => void;
  disabled?: boolean;
  className?: string;
}

/** Label chip, optionally removable (e.g. selected filters, multi-select values). */
export function Tag({
  label,
  tone = 'neutral',
  icon,
  onRemove,
  disabled = false,
  className,
}: TagProps) {
  return (
    <span className={cn(styles.tag, styles[tone], disabled && styles.disabled, className)}>
      {icon && (
        <span className={styles.icon} aria-hidden="true">
          {icon}
        </span>
      )}
      <span className={styles.label}>{label}</span>
      {onRemove && (
        <button
          type="button"
          className={styles.remove}
          onClick={onRemove}
          disabled={disabled}
          aria-label={`Remove ${label}`}
        >
          <X aria-hidden="true" />
        </button>
      )}
    </span>
  );
}
