import { type CSSProperties, type ReactNode } from 'react';

import { useInView } from '@/hooks/use-in-view';
import { cn } from '@/utils/class-names';

import styles from './Reveal.module.css';

export interface RevealProps {
  children: ReactNode;
  /** Position in a group; each step delays the entrance slightly for a staggered effect. */
  order?: number;
  className?: string;
}

/**
 * Fades and lifts its content in the first time it scrolls into view. Purely decorative:
 * content stays in the DOM and accessible throughout, and reduced-motion users see no motion.
 */
export function Reveal({ children, order = 0, className }: RevealProps) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const style = { '--reveal-order': order } as CSSProperties;

  return (
    <div ref={ref} className={cn(styles.reveal, inView && styles.visible, className)} style={style}>
      {children}
    </div>
  );
}
