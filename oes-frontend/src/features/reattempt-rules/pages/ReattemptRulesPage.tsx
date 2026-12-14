import { useSearchParams } from 'react-router';

import { Alert } from '@/components/alerts/Alert';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useAccess } from '@/hooks/use-access';
import { useReattemptRule, useReattemptRuleHistory } from '@/hooks/use-reattempt';
import { formatDisplayDay } from '@/utils/display-day';

import { REATTEMPT_RULES_MANAGE } from '../access';
import { RulesForm } from '../components/RulesForm';
import { RuleVersionHistory } from '../components/RuleVersionHistory';
import { ScopePicker } from '../components/ScopePicker';
import { RULES_CONTENT } from '../content/reattempt-rules-content';

import styles from '../ReattemptRules.module.css';

const COPY = RULES_CONTENT;

/** Admin: the Level 1 re-attempt rules, their active version and the version history. */
export function ReattemptRulesPage() {
  const can = useAccess();
  const [params, setParams] = useSearchParams();
  const examId = params.get('examId') || null;
  const rule = useReattemptRule(examId);
  const history = useReattemptRuleHistory(examId);

  const changeScope = (next: string | null) => {
    setParams(next ? { examId: next } : {}, { replace: true });
  };
  const header = <PageHeader title={COPY.pageTitle} description={COPY.intro} />;
  const picker = <ScopePicker key={examId ?? 'all'} examId={examId} onChange={changeScope} />;

  if (rule.isPending) {
    return (
      <div className={styles.page} aria-busy="true" aria-label={COPY.pageTitle}>
        {header}
        {picker}
        <Skeleton height="var(--size-dashboard-hero-min)" />
      </div>
    );
  }
  if (rule.isError) {
    return (
      <div className={styles.page}>
        {header}
        {picker}
        <ErrorState
          title={COPY.loadError.title}
          message={COPY.loadError.message}
          onRetry={() => void rule.refetch()}
          retrying={rule.isFetching}
        />
      </div>
    );
  }

  const active = rule.data;
  const inherits = examId !== null && active.source !== 'EXAM';
  return (
    <div className={styles.page}>
      {header}
      {picker}
      <Card as="section" aria-label={COPY.active.title} title={COPY.active.title}>
        <div className={styles.summary}>
          <Badge tone={active.source === 'DEFAULT' ? 'neutral' : 'primary'}>
            {COPY.active.sources[active.source]}
          </Badge>
          <span>{COPY.active.version(active.version)}</span>
          {active.effectiveFrom && (
            <span className={styles.muted}>
              {COPY.active.since} {formatDisplayDay(active.effectiveFrom)}
            </span>
          )}
          {active.updatedBy && (
            <span className={styles.muted}>
              {COPY.active.updatedBy} {active.updatedBy}
            </span>
          )}
        </div>
      </Card>
      {inherits && <Alert status="info">{COPY.active.inheritsLevel}</Alert>}
      {active.source === 'DEFAULT' && <Alert status="info">{COPY.active.inheritsBuiltIn}</Alert>}
      <RulesForm
        key={`${examId ?? 'all'}:${active.source}:${String(active.version)}`}
        rule={active}
        examId={examId}
        canManage={can(REATTEMPT_RULES_MANAGE)}
      />
      <RuleVersionHistory
        rules={history.data ?? []}
        loading={history.isPending}
        failed={history.isError}
        onRetry={() => void history.refetch()}
      />
    </div>
  );
}
