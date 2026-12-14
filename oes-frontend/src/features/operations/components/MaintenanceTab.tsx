import { useState } from 'react';
import { Pencil, Plus, Trash2, Wrench } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDeleteMaintenance, useMaintenanceWindows } from '@/hooks/use-operations';
import { type MaintenanceWindow } from '@/types/operations';

import { OPERATIONS_MANAGE } from '../access';
import { describeOpsFailure, formatInstant, type OpsFailure } from '../operations-model';
import { Feedback } from './Feedback';
import { MaintenanceDialog } from './MaintenanceDialog';

import styles from '../Operations.module.css';

/** Planned maintenance: expected alerts are muted, critical security and availability ones are not. */
export function MaintenanceTab() {
  const can = useAccess();
  const manage = can(OPERATIONS_MANAGE);
  const list = useMaintenanceWindows();
  const remove = useDeleteMaintenance();
  const [editing, setEditing] = useState<MaintenanceWindow | 'new' | null>(null);
  const [deleting, setDeleting] = useState<MaintenanceWindow | null>(null);
  const [failure, setFailure] = useState<OpsFailure | null>(null);

  const columns: DataTableColumn<MaintenanceWindow>[] = [
    { id: 'title', header: 'Window', hideable: false, cell: (row) => row.title },
    { id: 'scope', header: 'Scope', cell: (row) => row.scope },
    { id: 'starts', header: 'Starts', cell: (row) => formatInstant(row.startsAt) },
    { id: 'ends', header: 'Ends', cell: (row) => formatInstant(row.endsAt) },
    {
      id: 'status',
      header: 'Status',
      cell: (row) => (
        <Badge tone={row.phase === 'ACTIVE' ? 'warning' : 'neutral'}>
          {row.phase.toLowerCase()}
        </Badge>
      ),
    },
    ...(manage
      ? [
          {
            id: 'actions',
            header: 'Actions',
            hideable: false,
            cell: (row: MaintenanceWindow) => (
              <span className={styles.rowActions}>
                <Button
                  size="sm"
                  variant="secondary"
                  leadingIcon={<Pencil aria-hidden="true" />}
                  onClick={() => {
                    setEditing(row);
                  }}
                >
                  Edit
                  <span className="srOnly"> {row.title}</span>
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  leadingIcon={<Trash2 aria-hidden="true" />}
                  onClick={() => {
                    setDeleting(row);
                  }}
                >
                  Delete
                  <span className="srOnly"> {row.title}</span>
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className={styles.section}>
      <Feedback failure={failure} notice={null} />
      {manage && (
        <div className={styles.actions}>
          <Button
            leadingIcon={<Plus aria-hidden="true" />}
            onClick={() => {
              setEditing('new');
            }}
          >
            Plan a maintenance window
          </Button>
        </div>
      )}
      {list.isError ? (
        <ErrorState
          title="Could not load the maintenance windows"
          message={describeOpsFailure(list.error, 'load').message}
          onRetry={() => void list.refetch()}
        />
      ) : (
        <DataTable
          caption="Maintenance windows"
          hideCaption
          columns={columns}
          rows={list.data ?? []}
          getRowId={(row) => row.id}
          getRowLabel={(row) => row.title}
          loading={list.isPending}
          showColumnToggle={false}
          emptyState={
            <EmptyState
              icon={Wrench}
              title="No maintenance windows"
              description="Nothing is planned. All alerts are active."
            />
          }
        />
      )}
      {editing && (
        <MaintenanceDialog
          window={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this maintenance window?"
        description="Alerts it was muting become active again."
        confirmLabel="Delete window"
        tone="danger"
        onConfirm={async () => {
          if (!deleting) return;
          setFailure(null);
          await remove.mutateAsync(deleting.id);
          setDeleting(null);
        }}
        onError={(error) => {
          setFailure(describeOpsFailure(error, 'delete'));
          setDeleting(null);
        }}
        onCancel={() => {
          setDeleting(null);
        }}
      />
    </div>
  );
}
