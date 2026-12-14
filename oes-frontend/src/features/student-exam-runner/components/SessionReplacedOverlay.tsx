import { useState } from 'react';
import { MonitorSmartphone } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';

import styles from '../ExamRunner.module.css';

/**
 * Another window took the exam over. This one stops sending answers (two windows must never
 * save conflicting answers); the student can continue there or take the exam back here.
 */
export function SessionReplacedOverlay({ onTakeOver }: { onTakeOver: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div
      className={styles.gate}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="replaced-title"
    >
      <Card>
        <div className={styles.submittedBody}>
          <MonitorSmartphone aria-hidden="true" className={styles.blockedIcon} />
          <h2 id="replaced-title">This exam is open in another window</h2>
          <p>
            Continue there, or use this window instead. Using this window counts as a resume and
            reloads your saved answers. The exam clock keeps running either way.
          </p>
          <Button
            variant="primary"
            loading={busy}
            onClick={() => {
              setBusy(true);
              void onTakeOver().finally(() => {
                setBusy(false);
              });
            }}
          >
            Use this window
          </Button>
        </div>
      </Card>
    </div>
  );
}
