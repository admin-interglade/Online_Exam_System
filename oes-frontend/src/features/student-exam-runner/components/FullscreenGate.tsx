import { Maximize } from 'lucide-react';

import { Button } from '@/components/buttons/Button';

import { formatClock } from '../runner-model';

import styles from '../ExamRunner.module.css';

interface FullscreenGateProps {
  supported: boolean;
  refused: boolean;
  /** The student was in fullscreen and left it. */
  left: boolean;
  remaining: number;
  onEnter: () => void;
}

/**
 * Covers the exam until the browser is fullscreen. The first entry and a re-entry after an exit
 * both need a click (browsers refuse fullscreen otherwise). The clock keeps running.
 */
export function FullscreenGate({
  supported,
  refused,
  left,
  remaining,
  onEnter,
}: FullscreenGateProps) {
  return (
    <div className={styles.gate} role="dialog" aria-modal="true" aria-labelledby="gate-title">
      <div className={styles.gatePanel}>
        <h2 id="gate-title">{left ? 'You left fullscreen' : 'Fullscreen is required'}</h2>
        {supported ? (
          <>
            <p>
              {left
                ? 'This exam must stay in fullscreen. Leaving it has been recorded. Return to fullscreen to continue.'
                : 'This exam must run in fullscreen. Enter fullscreen to see the questions.'}
            </p>
            {refused ? (
              <p role="alert">
                The browser did not allow fullscreen. Press the button again and allow it when the
                browser asks.
              </p>
            ) : null}
            <p className={styles.muted}>Time remaining: {formatClock(remaining)}</p>
            <Button leadingIcon={<Maximize aria-hidden="true" />} onClick={onEnter}>
              {left ? 'Return to fullscreen' : 'Enter fullscreen'}
            </Button>
          </>
        ) : (
          <p role="alert">
            Your browser does not support fullscreen, so this exam cannot be taken here. Open it in
            the latest Chrome, Edge, Firefox or Safari.
          </p>
        )}
      </div>
    </div>
  );
}
