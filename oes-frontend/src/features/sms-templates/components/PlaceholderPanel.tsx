import { Plus } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { type MessagePlaceholder } from '@/types/messaging';

import { placeholderToken } from '../template-labels';

import styles from '../SmsTemplates.module.css';

export interface PlaceholderPanelProps {
  /** Null until an event type is chosen. */
  eventLabel: string | null;
  placeholders: readonly MessagePlaceholder[];
  /** Omit for a read-only list. */
  onInsert?: (token: string) => void;
}

/** The placeholders the backend supports for the chosen event type. */
export function PlaceholderPanel({ eventLabel, placeholders, onInsert }: PlaceholderPanelProps) {
  return (
    <Card
      as="section"
      aria-label="Supported placeholders"
      title="Placeholders"
      description={
        eventLabel === null
          ? 'Choose an event type to see its placeholders.'
          : onInsert
            ? `Supported for ${eventLabel}. Insert adds one at the cursor in the template text.`
            : `Supported for ${eventLabel}.`
      }
    >
      {eventLabel !== null && placeholders.length === 0 && (
        <p className={styles.muted}>This event type has no placeholders.</p>
      )}
      {placeholders.length > 0 && (
        <ul className={styles.placeholders}>
          {placeholders.map((placeholder) => {
            const token = placeholderToken(placeholder.name);
            return (
              <li key={placeholder.name} className={styles.placeholder}>
                <span className={styles.stack}>
                  <span className={styles.inline}>
                    <code className={styles.token}>{token}</code>
                    {placeholder.required && (
                      <Badge tone="warning" size="sm">
                        Required
                      </Badge>
                    )}
                  </span>
                  <span className={styles.muted}>{placeholder.description}</span>
                  <span className={styles.muted}>Sample: {placeholder.sample}</span>
                </span>
                {onInsert && (
                  <Button
                    variant="secondary"
                    size="sm"
                    leadingIcon={<Plus aria-hidden="true" />}
                    aria-label={`Insert ${token}`}
                    onClick={() => {
                      onInsert(token);
                    }}
                  >
                    Insert
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {placeholders.some((placeholder) => placeholder.required) && (
        <p className={styles.muted}>Required placeholders must appear in the template text.</p>
      )}
    </Card>
  );
}
