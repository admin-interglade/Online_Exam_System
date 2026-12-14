import { useId } from 'react';

import { clampPercent } from '../progress-model';

import styles from '../ImprovementPlan.module.css';

export interface ProgressMeterProps {
  label: string;
  value: number;
  /** Extra text under the bar, e.g. "2 of 5 materials completed". */
  detail?: string;
}

/** A progress bar that always states its value as text, so it never relies on colour or length. */
export function ProgressMeter({ label, value, detail }: ProgressMeterProps) {
  const id = useId();
  const percent = clampPercent(value);
  return (
    <div className={styles.meter}>
      <div className={styles.meterHead}>
        <label htmlFor={id}>{label}</label>
        <strong>{String(percent)}%</strong>
      </div>
      <progress id={id} className={styles.bar} max={100} value={percent} />
      {detail && <span className={styles.muted}>{detail}</span>}
    </div>
  );
}
