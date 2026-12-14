import { useState } from 'react';
import { ClipboardCheck, Play } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { StatCard } from '@/components/common/StatCard';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useReadinessLatest, useRunReadiness } from '@/hooks/use-operations';
import { type ReadinessCheck } from '@/types/operations';

import { OPERATIONS_MANAGE } from '../access';
import { Feedback } from '../components/Feedback';
import { OperationsNav } from '../components/OperationsNav';
import {
  CHECK_TEXT,
  describeOpsFailure,
  formatInstant,
  formatMs,
  type OpsFailure,
} from '../operations-model';

import styles from '../Operations.module.css';

/** The pre-exam readiness checklist: run it now and see the latest result. */
export function ReadinessPage() {
  const can = useAccess();
  const manage = can(OPERATIONS_MANAGE);
  const latest = useReadinessLatest();
  const run = useRunReadiness();
  const [failure, setFailure] = useState<OpsFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const data = latest.data;

  const runNow = () => {
    setFailure(null);
    setNotice(null);
    run.mutate(null, {
      onSuccess: () => {
        setNotice('The readiness check finished.');
      },
      onError: (error) => {
        setFailure(describeOpsFailure(error, 'readiness'));
      },
    });
  };

  const columns: DataTableColumn<ReadinessCheck>[] = [
    { id: 'name', header: 'Check', hideable: false, cell: (row) => row.name },
    {
      id: 'status',
      header: 'Result',
      cell: (row) => (
        <Badge tone={CHECK_TEXT[row.status].tone} dot>
          {CHECK_TEXT[row.status].label}
        </Badge>
      ),
    },
    { id: 'message', header: 'Details', cell: (row) => row.message ?? '—' },
    { id: 'duration', header: 'Time', align: 'end', cell: (row) => formatMs(row.durationMs) },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Monitoring readiness"
        description="Health of every dependency an exam needs. Run it before a scheduled exam."
        actions={
          manage ? (
            <Button
              leadingIcon={<Play aria-hidden="true" />}
              loading={run.isPending}
              onClick={runNow}
            >
              Run the checks now
            </Button>
          ) : undefined
        }
      />
      <OperationsNav />
      <Feedback failure={failure} notice={notice} />
      {latest.isPending && <p className={styles.muted}>Loading the latest result…</p>}
      {latest.isError && (
        <ErrorState
          title="Could not load the readiness result"
          message={describeOpsFailure(latest.error, 'load').message}
          onRetry={() => void latest.refetch()}
        />
      )}
      {latest.isSuccess && !data && (
        <EmptyState
          icon={ClipboardCheck}
          title="No readiness check yet"
          description="Run the checks to see the state of each dependency."
        />
      )}
      {data && (
        <>
          <div className={styles.grid}>
            <StatCard
              label="Overall"
              value={CHECK_TEXT[data.overall].label}
              tone={
                data.overall === 'ok' ? 'success' : data.overall === 'warn' ? 'warning' : 'error'
              }
            />
            <StatCard label="Run at" value={formatInstant(data.completedAt ?? data.startedAt)} />
            <StatCard
              label="Failing"
              value={data.results.filter((entry) => entry.status === 'fail').length}
            />
            <StatCard
              label="Warnings"
              value={data.results.filter((entry) => entry.status === 'warn').length}
            />
          </div>
          <DataTable
            caption="Readiness checks"
            columns={columns}
            rows={data.results}
            getRowId={(row) => row.name}
            getRowLabel={(row) => row.name}
            showColumnToggle={false}
          />
        </>
      )}
    </div>
  );
}
