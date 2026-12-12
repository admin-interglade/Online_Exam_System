import { useState } from 'react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { Checkbox } from '@/components/inputs/Checkbox';

import styles from '../ExamStart.module.css';

export interface DeclarationPanelProps {
  /** The declaration exactly as the server sent it. */
  declaration: { version: string; text: string };
  /** The server has recorded this declaration for the student. */
  recorded: boolean;
  pending: boolean;
  /** A readable reason the last attempt to record failed, if it did. */
  error: string | null;
  /** The text changed while the student was reading: they must read it again. */
  updated: string | null;
  /** The student cannot record it (no permission): the panel only explains. */
  disabled: boolean;
  onRecord: (version: string) => void;
}

/**
 * The declaration the student must accept. Ticking the box only enables the button: the
 * declaration counts once the server recorded it and the page was re-read, never because of the
 * checkbox. A changed version is refused by the server and the new text is shown.
 */
export function DeclarationPanel({
  declaration,
  recorded,
  pending,
  error,
  updated,
  disabled,
  onRecord,
}: DeclarationPanelProps) {
  const [accepted, setAccepted] = useState(false);
  return (
    <Card
      as="section"
      title="Declaration"
      description={`Version ${declaration.version}`}
      actions={
        recorded ? (
          <Badge tone="success" dot>
            Declaration recorded
          </Badge>
        ) : (
          <Badge tone="warning" dot>
            Not recorded yet
          </Badge>
        )
      }
    >
      <div className={styles.consent}>
        {updated && (
          <Alert status="info" title="The declaration was updated">
            {updated}
          </Alert>
        )}
        <p className={styles.declaration}>{declaration.text}</p>
        {error && (
          <Alert status="error" title="Declaration not recorded">
            {error}
          </Alert>
        )}
        {!recorded && (
          <>
            <Checkbox
              label="I have read the instructions and accept this declaration"
              checked={accepted}
              disabled={pending || disabled}
              onChange={(event) => {
                setAccepted(event.target.checked);
              }}
            />
            <div className={styles.actions}>
              <Button
                variant="secondary"
                loading={pending}
                disabled={!accepted || disabled}
                onClick={() => {
                  if (!pending) onRecord(declaration.version);
                }}
              >
                Accept and record declaration
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
