import { type CSSProperties } from 'react';

import { type FunnelStage } from '@/types/organization-dashboard';

import { formatCount } from '../../portal-admin/format';
import { formatRate } from '../../school-admin/format-rate';
import { STAGE_LABELS } from './funnel-labels';

import styles from './org-dashboard.module.css';

/**
 * The funnel as horizontal bars, widths relative to Registered. Every stage states its count
 * and its conversion with the denominator named, so the list is its own text alternative.
 */
export function FunnelChart({ stages, label }: { stages: readonly FunnelStage[]; label: string }) {
  const registered = stages[0]?.count ?? 0;
  return (
    <ol className={styles.funnel} aria-label={label}>
      {stages.map((stage) => {
        const width = registered > 0 ? (stage.count / registered) * 100 : 0;
        const conversion = stage.fromPrevious;
        return (
          <li key={stage.stage} className={styles.funnelStage}>
            <span className={styles.funnelLabel}>{STAGE_LABELS[stage.stage]}</span>
            <span className={styles.funnelTrack} aria-hidden="true">
              <span
                className={styles.funnelBar}
                style={{ '--fill': `${width}%` } as CSSProperties}
              />
            </span>
            <span className={styles.funnelValue}>
              <strong>{formatCount(stage.count)}</strong>
              {conversion && (
                <span className={styles.denominator}>
                  {formatRate(conversion.rate)} of {formatCount(conversion.denominator)}{' '}
                  {STAGE_LABELS[conversion.denominatorStage].toLowerCase()}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
