import { useMemo, useState } from 'react';
import { Gauge, Save } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Checkbox } from '@/components/inputs/Checkbox';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useAlertProfiles, useSaveAlertProfiles } from '@/hooks/use-operations';
import {
  type AlertProfileGroup,
  type AlertProfileUpdate,
  type ProfileRow,
} from '@/types/operations';

import { OPERATIONS_MANAGE } from '../access';
import {
  describeOpsFailure,
  type OpsFailure,
  validateMinutes,
  validateThreshold,
} from '../operations-model';
import { Feedback } from './Feedback';

import styles from '../Operations.module.css';

/** One editable line: an alert, a mode and a level. */
interface Line {
  alertKey: string;
  title: string;
  unit: string;
  direction: 'above' | 'below';
  row: ProfileRow;
}

const keyOf = (line: Pick<Line, 'alertKey'> & { row: Pick<ProfileRow, 'mode' | 'level'> }) =>
  `${line.alertKey}|${line.row.mode}|${line.row.level}`;

const flatten = (groups: readonly AlertProfileGroup[]): Line[] =>
  groups.flatMap((group) =>
    group.rows.map((row) => ({
      alertKey: group.alertKey,
      title: group.title,
      unit: group.unit,
      direction: group.direction,
      row,
    })),
  );

interface Draft {
  threshold: string;
  forSeconds: string;
  enabled: boolean;
}

/**
 * Alert thresholds for normal and exam-window mode. Prometheus reads them from the application,
 * so a change here applies without editing alert rules. Only the lines you changed are sent.
 */
export function ThresholdsTab() {
  const can = useAccess();
  const manage = can(OPERATIONS_MANAGE);
  const list = useAlertProfiles();
  const save = useSaveAlertProfiles();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<OpsFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const lines = useMemo(() => flatten(list.data?.items ?? []), [list.data]);

  const draftOf = (line: Line): Draft =>
    drafts[keyOf(line)] ?? {
      threshold: String(line.row.threshold),
      forSeconds: String(line.row.forSeconds),
      enabled: line.row.enabled,
    };

  const change = (line: Line, patch: Partial<Draft>) => {
    setDrafts((current) => ({ ...current, [keyOf(line)]: { ...draftOf(line), ...patch } }));
    setErrors((current) => ({ ...current, [keyOf(line)]: '' }));
  };

  const submit = () => {
    const problems: Record<string, string> = {};
    const items: AlertProfileUpdate[] = [];
    for (const line of lines) {
      if (!(keyOf(line) in drafts)) continue;
      const draft = draftOf(line);
      const problem =
        validateThreshold(draft.threshold) ?? validateMinutes(draft.forSeconds, 'Duration', 86_400);
      if (problem) problems[keyOf(line)] = problem;
      items.push({
        alertKey: line.alertKey,
        mode: line.row.mode,
        level: line.row.level,
        threshold: Number(draft.threshold),
        forSeconds: Number(draft.forSeconds),
        severity: line.row.severity,
        enabled: draft.enabled,
      });
    }
    setErrors(problems);
    if (Object.keys(problems).length > 0 || items.length === 0) return;
    setFailure(null);
    setNotice(null);
    save.mutate(items, {
      onSuccess: () => {
        setDrafts({});
        setNotice('The thresholds are saved.');
      },
      onError: (error) => {
        setFailure(describeOpsFailure(error, 'save'));
      },
    });
  };

  const columns: DataTableColumn<Line>[] = [
    {
      id: 'alert',
      header: 'Alert',
      hideable: false,
      cell: (line) => (
        <span className={styles.stack}>
          <span className={styles.name}>{line.title}</span>
          <span className={styles.muted}>
            {line.direction === 'above' ? 'Fires above' : 'Fires below'} the threshold
            {line.unit ? ` (${line.unit})` : ''}
          </span>
        </span>
      ),
    },
    {
      id: 'mode',
      header: 'Mode',
      cell: (line) => (line.row.mode === 'exam' ? 'Exam window' : 'Normal'),
    },
    { id: 'level', header: 'Level', cell: (line) => line.row.level },
    { id: 'severity', header: 'Severity', cell: (line) => line.row.severity },
    {
      id: 'threshold',
      header: 'Threshold',
      cell: (line) => (
        <TextInput
          label={`Threshold for ${line.title} ${line.row.mode} ${line.row.level}`}
          hideLabel
          inputMode="decimal"
          readOnly={!manage}
          value={draftOf(line).threshold}
          error={errors[keyOf(line)] || undefined}
          onChange={(event) => {
            change(line, { threshold: event.target.value });
          }}
        />
      ),
    },
    {
      id: 'for',
      header: 'For (s)',
      cell: (line) => (
        <TextInput
          label={`Duration for ${line.title} ${line.row.mode} ${line.row.level}`}
          hideLabel
          inputMode="numeric"
          readOnly={!manage}
          value={draftOf(line).forSeconds}
          onChange={(event) => {
            change(line, { forSeconds: event.target.value });
          }}
        />
      ),
    },
    {
      id: 'enabled',
      header: 'On',
      cell: (line) => (
        <Checkbox
          label={
            <span className="srOnly">{`Enable ${line.title} ${line.row.mode} ${line.row.level}`}</span>
          }
          disabled={!manage}
          checked={draftOf(line).enabled}
          onChange={(event) => {
            change(line, { enabled: event.target.checked });
          }}
        />
      ),
    },
  ];

  return (
    <div className={styles.section}>
      <Feedback failure={failure} notice={notice} />
      {list.data?.examWindowActive && (
        <Alert status="info" title="An exam window is active">
          The exam thresholds are in force right now. Changes apply to running alerts within a
          minute.
        </Alert>
      )}
      {manage && (
        <div className={styles.actions}>
          <Button
            leadingIcon={<Save aria-hidden="true" />}
            loading={save.isPending}
            disabled={Object.keys(drafts).length === 0}
            onClick={submit}
          >
            Save thresholds
          </Button>
        </div>
      )}
      {list.isError ? (
        <ErrorState
          title="Could not load the thresholds"
          message={describeOpsFailure(list.error, 'load').message}
          onRetry={() => void list.refetch()}
        />
      ) : (
        <DataTable
          caption="Alert thresholds"
          hideCaption
          columns={columns}
          rows={lines}
          getRowId={keyOf}
          getRowLabel={(line) => line.title}
          loading={list.isPending}
          showColumnToggle={false}
          emptyState={
            <EmptyState
              icon={Gauge}
              title="No thresholds"
              description="The server has no configurable thresholds yet."
            />
          }
        />
      )}
    </div>
  );
}
