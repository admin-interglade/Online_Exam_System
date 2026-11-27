import { type LucideIcon } from 'lucide-react';

import { Reveal } from '@/components/common/Reveal';
import { cn } from '@/utils/class-names';

import styles from './FeatureGrid.module.css';

export interface FeatureGridItem {
  icon: LucideIcon;
  /** Also used as the React key, so keep titles unique within a grid. */
  title: string;
  body: string;
}

export interface FeatureGridProps {
  items: readonly FeatureGridItem[];
  /** Number of columns on wide screens. */
  columns?: 3 | 4;
}

/** Responsive grid of icon cards with a gradient icon tile, staggered reveal and hover lift. */
export function FeatureGrid({ items, columns = 3 }: FeatureGridProps) {
  return (
    <ul className={cn(styles.grid, columns === 4 && styles.four)}>
      {items.map((item, index) => {
        const Icon = item.icon;
        return (
          <li key={item.title} className={styles.item}>
            <Reveal order={index} className={styles.reveal}>
              <div className={styles.card}>
                <span className={styles.icon} aria-hidden="true">
                  <Icon />
                </span>
                <h3 className={styles.title}>{item.title}</h3>
                <p className={styles.body}>{item.body}</p>
              </div>
            </Reveal>
          </li>
        );
      })}
    </ul>
  );
}
