import { useState } from 'react';

import { type Size } from '@/types/ui';
import { cn } from '@/utils/class-names';

import styles from './Avatar.module.css';

export interface AvatarProps {
  /** Person or entity name; used for alt text and the initials fallback. */
  name: string;
  src?: string | undefined;
  size?: Size;
  /** Set when an adjacent visible label already names the person. */
  decorative?: boolean;
  className?: string;
}

const MAX_INITIALS = 2;

/** Up to two initials from the first and last words of a name. */
function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : [words[0]];
  return picked
    .map((word) => word?.charAt(0) ?? '')
    .join('')
    .slice(0, MAX_INITIALS)
    .toUpperCase();
}

/** Circular user image with initials fallback when there is no image or it fails to load. */
export function Avatar({ name, src, size = 'md', decorative = false, className }: AvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = Boolean(src) && failedSrc !== src;

  return (
    <span
      className={cn(styles.avatar, styles[size], className)}
      role={decorative || showImage ? undefined : 'img'}
      aria-label={decorative || showImage ? undefined : name}
      aria-hidden={decorative || undefined}
    >
      {showImage ? (
        <img
          className={styles.image}
          src={src}
          alt={decorative ? '' : name}
          onError={() => {
            setFailedSrc(src ?? null);
          }}
        />
      ) : (
        <span aria-hidden="true">{getInitials(name)}</span>
      )}
    </span>
  );
}
