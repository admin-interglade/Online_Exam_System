import { type ReactNode } from 'react';

import { Button } from '@/components/buttons/Button';

export interface ExamAction {
  readonly id: string;
  readonly label: string;
  readonly onClick: () => void;
  readonly icon?: ReactNode;
  readonly variant?: 'primary' | 'secondary';
  readonly disabled?: boolean;
  readonly loading?: boolean;
}

/**
 * The buttons of an exam card. Which actions exist, and whether they are enabled, is decided by
 * the card from the backend's flags; this only renders them. A loading action is also disabled,
 * so a second click cannot send a second request.
 */
export function ExamActionButtons({
  actions,
  className,
}: {
  actions: readonly ExamAction[];
  className?: string;
}) {
  if (actions.length === 0) return null;
  return (
    <div className={className}>
      {actions.map((action) => (
        <Button
          key={action.id}
          variant={action.variant ?? 'secondary'}
          size="sm"
          leadingIcon={action.icon}
          loading={action.loading ?? false}
          disabled={(action.disabled ?? false) || (action.loading ?? false)}
          onClick={action.onClick}
        >
          {action.label}
        </Button>
      ))}
    </div>
  );
}
