import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Save } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { useAccess } from '@/hooks/use-access';
import { useLeaderboardRules, useSaveLeaderboardRules } from '@/hooks/use-leaderboard';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { type LeaderboardRules } from '@/types/leaderboard';

import { LEADERBOARD_ADMIN_MANAGE } from '../access';
import { RulesEditor } from '../components/RulesEditor';
import {
  draftsFromRules,
  formatDateTime,
  type RuleDraft,
  rulesFromDrafts,
  validateRuleDrafts,
} from '../leaderboard-model';
import { LEADERBOARD_PATHS } from '../paths';

import styles from '../Leaderboard.module.css';

function RulesForm({
  examId,
  rules,
  canEdit,
}: {
  examId: string;
  rules: LeaderboardRules;
  canEdit: boolean;
}) {
  const notify = useNotify();
  const save = useSaveLeaderboardRules(examId);
  const [drafts, setDrafts] = useState<RuleDraft[]>(() => draftsFromRules(rules.rules));
  const [attempted, setAttempted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const checks = validateRuleDrafts(drafts);
  const valid = checks.form === null && checks.rows.every((row) => Object.keys(row).length === 0);
  const failure = save.error ? normalizeApiError(save.error) : null;

  const submit = async () => {
    const saved = await save.mutateAsync({
      ruleVersion: rules.ruleVersion,
      rules: rulesFromDrafts(drafts),
    });
    setConfirming(false);
    notify.success(`Ranking rules saved (version ${String(saved.ruleVersion)}).`);
  };

  return (
    <Card
      as="section"
      title="Tie-breaking rules"
      description="Applied in priority order (1 first). Equal on every rule: the student ID decides, so ranks are always unique."
    >
      <div className={styles.column}>
        {failure && (
          <Alert status="error" title="The rules were not saved" onDismiss={() => save.reset()}>
            {failure.code === 'LEADERBOARD_RULES_CONFLICT'
              ? 'Someone else changed these rules. The latest version is shown now; apply your changes again.'
              : (failure.fieldErrors[0]?.issue ?? failure.userMessage)}
          </Alert>
        )}
        {attempted && checks.form && <Alert status="warning">{checks.form}</Alert>}
        <RulesEditor
          drafts={drafts}
          errors={checks.rows}
          showErrors={attempted}
          disabled={!canEdit || save.isPending}
          onChange={setDrafts}
        />
        {canEdit && (
          <div className={styles.actions}>
            <Button
              leadingIcon={<Save aria-hidden="true" />}
              loading={save.isPending}
              onClick={() => {
                setAttempted(true);
                if (valid) setConfirming(true);
              }}
            >
              Save rules
            </Button>
            <Button
              variant="tertiary"
              disabled={save.isPending}
              onClick={() => setDrafts(draftsFromRules(rules.rules))}
            >
              Discard changes
            </Button>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        title="Save the ranking rules?"
        description={`They apply to the next calculation of every ${rules.levelName} exam. Rankings already calculated or published keep the rules they were calculated with.`}
        confirmLabel="Save rules"
        onConfirm={submit}
        onError={() => setConfirming(false)}
        onCancel={() => setConfirming(false)}
      />
    </Card>
  );
}

/** Admin → Exams → Leaderboard Rules: the versioned tie-breaking rules of the exam's level. */
export function LeaderboardRulesPage() {
  const { examId = '' } = useParams();
  const can = useAccess();
  const rules = useLeaderboardRules(examId);
  const back = (
    <Link className={styles.back} to={LEADERBOARD_PATHS.management(examId)}>
      <ArrowLeft aria-hidden="true" /> Leaderboard management
    </Link>
  );

  if (rules.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        {back}
        <Skeleton height="calc(var(--size-control-lg) * 5)" />
      </div>
    );
  }
  if (rules.isError) {
    return (
      <div className={styles.page}>
        {back}
        <ErrorState
          title="Rules unavailable"
          message={normalizeApiError(rules.error).userMessage}
          retrying={rules.isFetching}
          onRetry={() => void rules.refetch()}
        />
      </div>
    );
  }

  const data = rules.data;
  return (
    <div className={styles.page}>
      {back}
      <PageHeader
        title="Leaderboard rules"
        description={`${data.levelName} · ${data.isDefault ? 'default rules (none saved yet)' : `version ${String(data.ruleVersion)}, saved ${formatDateTime(data.updatedAt)}`}`}
        actions={data.isDefault && <Badge tone="info">Default</Badge>}
      />
      <RulesForm
        key={data.ruleVersion}
        examId={examId}
        rules={data}
        canEdit={can(LEADERBOARD_ADMIN_MANAGE)}
      />
    </div>
  );
}
