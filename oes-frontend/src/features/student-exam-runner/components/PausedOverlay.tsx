import { PauseCircle } from 'lucide-react';

import { Card } from '@/components/common/Card';
import { type PausedState } from '@/types/exam-runner';

import styles from '../ExamRunner.module.css';

/**
 * A proctoring rule paused the exam (docs/proctoring-rules-api.md). The clock is frozen and
 * answers wait on this device until a reviewer lets the exam continue; the page checks with the
 * server every few seconds and closes this by itself.
 */
export function PausedOverlay({ paused }: { paused: PausedState }) {
  return (
    <div
      className={styles.gate}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="paused-title"
    >
      <Card>
        <div className={styles.submittedBody}>
          <PauseCircle aria-hidden="true" className={styles.blockedIcon} />
          <h2 id="paused-title">Your exam is paused</h2>
          <p>
            {paused.reason ??
              'Your exam has been paused. A proctor will review it before you can continue.'}
          </p>
          <p role="status">
            Your time is not running and your answers are kept. Keep this page open: the exam
            continues here as soon as it is resumed.
          </p>
        </div>
      </Card>
    </div>
  );
}
