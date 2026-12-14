import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { LifeBuoy, Plus } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useIncidents } from '@/hooks/use-operations';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/slices/auth-slice';
import { type Incident, type IncidentQuery } from '@/types/operations';

import { OPERATIONS_MANAGE, OPERATIONS_PATHS } from '../access';
import { IncidentCreateDialog } from '../components/IncidentCreateDialog';
import { OperationsNav } from '../components/OperationsNav';
import {
  describeOpsFailure,
  formatDuration,
  formatInstant,
  PAGE_SIZE_OPTIONS,
  SEVERITY_OPTIONS,
  SEVERITY_TEXT,
  STATUS_OPTIONS,
  STATUS_TEXT,
} from '../operations-model';

import styles from '../Operations.module.css';

const OWNER_OPTIONS = [{ value: 'me', label: 'Owned by me' }];

/** The incident list with severity, status and owner filters. */
export function IncidentsPage() {
  const navigate = useNavigate();
  const can = useAccess();
  const manage = can(OPERATIONS_MANAGE);
  const user = useAppSelector(selectCurrentUser);
  const [severity, setSeverity] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  const [paging, setPaging] = useState<{ page: number; pageSize: number }>({
    page: 1,
    pageSize: PAGE_SIZE_OPTIONS[0],
  });
  const [creating, setCreating] = useState(false);
  const resetPage = () => {
    setPaging((current) => ({ ...current, page: 1 }));
  };

  const query = useMemo<IncidentQuery>(
    () => ({
      severity,
      status,
      ownerUserId: owner === 'me' ? (user?.id ?? null) : null,
      ...paging,
    }),
    [severity, status, owner, user?.id, paging],
  );
  const list = useIncidents(query);

  const columns: DataTableColumn<Incident>[] = [
    {
      id: 'incident',
      header: 'Incident',
      hideable: false,
      cell: (row) => (
        <span className={styles.stack}>
          <Link className={styles.name} to={OPERATIONS_PATHS.incident(row.id)}>
            {row.number}: {row.title}
          </Link>
          <span className={styles.muted}>{row.affectedService ?? 'No service named'}</span>
        </span>
      ),
    },
    {
      id: 'severity',
      header: 'Severity',
      cell: (row) => (
        <Badge tone={SEVERITY_TEXT[row.severity].tone} dot>
          {SEVERITY_TEXT[row.severity].label}
        </Badge>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (row) => (
        <Badge tone={STATUS_TEXT[row.status].tone}>{STATUS_TEXT[row.status].label}</Badge>
      ),
    },
    { id: 'owner', header: 'Owner', cell: (row) => row.ownerName ?? 'Unassigned' },
    { id: 'started', header: 'Started', cell: (row) => formatInstant(row.startedAt) },
    {
      id: 'duration',
      header: 'Open for',
      cell: (row) => formatDuration(row.startedAt, row.resolvedAt),
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Incidents"
        description="Track each production problem from detection to resolution."
        actions={
          manage ? (
            <Button
              leadingIcon={<Plus aria-hidden="true" />}
              onClick={() => {
                setCreating(true);
              }}
            >
              Open an incident
            </Button>
          ) : undefined
        }
      />
      <OperationsNav />
      <div className={styles.toolbar}>
        <Select
          label="Severity"
          placeholder="All severities"
          clearable
          options={SEVERITY_OPTIONS}
          value={severity}
          onChange={(value) => {
            setSeverity(value);
            resetPage();
          }}
        />
        <Select
          label="Status"
          placeholder="All statuses"
          clearable
          options={STATUS_OPTIONS}
          value={status}
          onChange={(value) => {
            setStatus(value);
            resetPage();
          }}
        />
        <Select
          label="Owner"
          placeholder="Anyone"
          clearable
          options={OWNER_OPTIONS}
          value={owner}
          onChange={(value) => {
            setOwner(value);
            resetPage();
          }}
        />
      </div>
      <DataTable
        caption="Incidents"
        hideCaption
        columns={columns}
        rows={[...(list.data?.items ?? [])]}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.title}
        loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
        error={list.isError ? describeOpsFailure(list.error, 'load').message : false}
        onRetry={() => void list.refetch()}
        showColumnToggle={false}
        pagination={
          list.data
            ? {
                page: paging.page,
                pageSize: paging.pageSize,
                totalItems: list.data.page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  setPaging((current) => ({ ...current, page: next }));
                },
                onPageSizeChange: (next) => {
                  setPaging({ page: 1, pageSize: next });
                },
              }
            : undefined
        }
        emptyState={
          <EmptyState
            icon={LifeBuoy}
            title="No incidents"
            description="No incident matches these filters."
          />
        }
      />
      {creating && (
        <IncidentCreateDialog
          onCreated={(incident) => {
            void navigate(OPERATIONS_PATHS.incident(incident.id));
          }}
          onClose={() => {
            setCreating(false);
          }}
        />
      )}
    </div>
  );
}
