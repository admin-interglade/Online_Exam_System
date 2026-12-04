import { Link } from 'react-router';
import { MessageCircleMore } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { cn } from '@/utils/class-names';

import styles from './SupportCard.module.css';

export interface SupportCardProps {
  title: string;
  description: string;
  /** Where the card leads; the public contact page by default. */
  to?: string;
  className?: string;
}

/** "Need help?" card linking to support, shown beside registration and payment forms. */
export function SupportCard({
  title,
  description,
  to = ROUTES.CONTACT,
  className,
}: SupportCardProps) {
  return (
    <Link to={to} className={cn(styles.card, className)}>
      <span className={styles.icon} aria-hidden="true">
        <MessageCircleMore />
      </span>
      <span className={styles.text}>
        <span className={styles.title}>{title}</span>
        <span className={styles.description}>{description}</span>
      </span>
    </Link>
  );
}
