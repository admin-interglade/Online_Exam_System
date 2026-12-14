import { Card } from '@/components/common/Card';
import { DataTable } from '@/components/tables/DataTable';
import { type DataTableColumn } from '@/components/tables/types';
import { type ReattemptRule } from '@/types/reattempt';
import { formatDisplayDay } from '@/utils/display-day';

import { RULES_CONTENT } from '../content/reattempt-rules-content';

const COPY = RULES_CONTENT.history;

const dash = (value: string) => (value === '' ? COPY.notAvailable : value);

const COLUMNS: DataTableColumn<ReattemptRule>[] = [
  {
    id: 'version',
    header: COPY.columns.version,
    hideable: false,
    cell: (rule) => (rule.version === null ? COPY.notAvailable : `v${String(rule.version)}`),
  },
  {
    id: 'scope',
    header: COPY.columns.scope,
    cell: (rule) => RULES_CONTENT.active.sources[rule.source],
  },
  { id: 'attempts', header: COPY.columns.attempts, align: 'end', cell: (r) => r.maxAttempts },
  { id: 'cooling', header: COPY.columns.cooling, align: 'end', cell: (r) => r.coolingPeriodDays },
  { id: 'gap', header: COPY.columns.gap, align: 'end', cell: (r) => r.minimumGapDays },
  {
    id: 'fee',
    header: COPY.columns.fee,
    align: 'end',
    // The currency belongs to the payments module; a rule carries an amount only.
    cell: (r) => (r.freeReattempt ? COPY.free : r.reattemptFee.toFixed(2)),
  },
  {
    id: 'reuse',
    header: COPY.columns.reuse,
    cell: (r) => RULES_CONTENT.fields.reusePolicies[r.questionReusePolicy],
  },
  {
    id: 'since',
    header: COPY.columns.since,
    cell: (r) => dash(formatDisplayDay(r.effectiveFrom)),
  },
  { id: 'by', header: COPY.columns.by, cell: (r) => dash(r.updatedBy ?? '') },
];

export interface RuleVersionHistoryProps {
  rules: readonly ReattemptRule[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
}

/** Every saved version, newest first. Read-only. */
export function RuleVersionHistory({ rules, loading, failed, onRetry }: RuleVersionHistoryProps) {
  return (
    <Card as="section" aria-label={COPY.title} title={COPY.title} flush>
      <DataTable
        caption={COPY.caption}
        hideCaption
        columns={COLUMNS}
        rows={rules}
        getRowId={(rule) => rule.ruleId ?? `${rule.source}-${String(rule.version)}`}
        getRowLabel={(rule) => `version ${String(rule.version)}`}
        showColumnToggle={false}
        loading={loading}
        error={failed ? COPY.error : false}
        onRetry={onRetry}
        emptyState={COPY.empty}
      />
    </Card>
  );
}
