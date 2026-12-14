import { useState } from 'react';
import { CalendarClock, Pencil } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useExamWindows } from '@/hooks/use-operations';
import { type ExamWindow } from '@/types/operations';

import { OPERATIONS_MANAGE } from '../access';
import { describeOpsFailure, formatInstant } from '../operations-model';
import { ExamWindowDialog } from './ExamWindowDialog';

import styles from '../Operations.module.css';

/** Heightened-monitoring windows around each scheduled exam, created from the exam schedule. */
export function ExamWindowsTab() {
  const can = useAccess();
  const manage = can(OPERATIONS_MANAGE);
  const list = useExamWindows();
  const [editing, setEditing] = useState<ExamWindow | null>(null);

  const columns: DataTableColumn<ExamWindow>[] = [
    {
      id: 'exam',
      header: 'Exam',
      hideable: false,
      cell: (row) => (
        <span className={styles.stack}>
          <span className={styles.name}>{row.examName}</span>
          {row.examCycleId && <span className={styles.muted}>Cycle {row.examCycleId}</span>}
        </span>
      ),
    },
    { id: 'start', header: 'Exam starts', cell: (row) => formatInstant(row.startTime) },
    { id: 'end', header: 'Exam ends', cell: (row) => formatInstant(row.endTime) },
    { id: 'prep', header: 'Prep (min)', align: 'end', cell: (row) => row.prepMinutes },
    { id: 'grace', header: 'Grace (min)', align: 'end', cell: (row) => row.gracePeriodMinutes },
    { id: 'profile', header: 'Profile', cell: (row) => row.alertProfile },
    {
      id: 'status',
      header: 'State',
      cell: (row) => (
        <Badge tone={row.state === 'ACTIVE' ? 'warning' : 'neutral'}>
          {row.enabled ? row.state.toLowerCase() : 'disabled'}
        </Badge>
      ),
    },
    ...(manage
      ? [
          {
            id: 'actions',
            header: 'Actions',
            hideable: false,
            cell: (row: ExamWindow) => (
              <Button
                size="sm"
                variant="secondary"
                leadingIcon={<Pencil aria-hidden="true" />}
                onClick={() => {
                  setEditing(row);
                }}
              >
                Edit
                <span className="srOnly"> {row.examName}</span>
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className={styles.section}>
      {list.isError ? (
        <ErrorState
          title="Could not load the exam windows"
          message={describeOpsFailure(list.error, 'load').message}
          onRetry={() => void list.refetch()}
        />
      ) : (
        <DataTable
          caption="Exam monitoring windows"
          hideCaption
          columns={columns}
          rows={list.data?.items ?? []}
          getRowId={(row) => row.examId}
          getRowLabel={(row) => row.examName}
          loading={list.isPending}
          showColumnToggle={false}
          emptyState={
            <EmptyState
              icon={CalendarClock}
              title="No exam windows"
              description="Windows appear here when an exam is scheduled."
            />
          }
        />
      )}
      {editing && (
        <ExamWindowDialog
          window={editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
