import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, RefreshCw, Search, UserPlus, Users } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { EXAM_SCHEDULING_PATHS } from '@/features/exam-scheduling/access';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useEligibilityList, useSyncEligibility } from '@/hooks/use-level-eligibility';
import {
  type EligibilityItem,
  type EligibilityQuery,
  type EligibilityStatus,
} from '@/types/level-eligibility';

import { LEVEL_ELIGIBILITY_MANAGE } from '../access';
import { GrantDialog } from '../components/GrantDialog';
import { RevokeDialog } from '../components/RevokeDialog';
import {
  describeEligibilityFailure,
  type EligibilityFailure,
  formatDate,
  ORIGIN_TEXT,
  PAGE_SIZE_OPTIONS,
  STATUS_OPTIONS,
  STATUS_TEXT,
  syncMessage,
} from '../eligibility-model';

import styles from '../LevelEligibility.module.css';

/**
 * Who may take one exam: the students who qualified through the previous level and anyone an
 * administrator granted. Central admins can sync, grant and withdraw. The buttons are a
 * convenience: the server repeats every check and audits every change.
 */
export function LevelEligibilityPage() {
  const { examId = '' } = useParams();
  const can = useAccess();
  const manage = can(LEVEL_ELIGIBILITY_MANAGE);
  const [filters, setFilters] = useState<{
    status: EligibilityStatus | null;
    page: number;
    pageSize: number;
  }>({ status: null, page: 1, pageSize: PAGE_SIZE_OPTIONS[0] });
  const [searchText, setSearchText] = useState('');
  const debounced = useDebouncedValue(searchText).trim();
  const query = useMemo<EligibilityQuery>(
    () => ({ ...filters, search: debounced }),
    [filters, debounced],
  );
  const list = useEligibilityList(examId, query);
  const sync = useSyncEligibility(examId);
  const [granting, setGranting] = useState(false);
  const [revoking, setRevoking] = useState<EligibilityItem | null>(null);
  const [failure, setFailure] = useState<EligibilityFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const filtered = query.search !== '' || query.status !== null;

  const runSync = () => {
    setFailure(null);
    setNotice(null);
    sync.mutate(undefined, {
      onSuccess: (result) => {
        setNotice(syncMessage(result.created, result.alreadyEligible));
      },
      onError: (error) => {
        setFailure(describeEligibilityFailure(error, 'sync'));
      },
    });
  };

  const columns: DataTableColumn<EligibilityItem>[] = [
    {
      id: 'student',
      header: 'Student',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <span className={styles.name}>{item.name}</span>
          <span className={styles.muted}>{item.email ?? item.studentId}</span>
        </span>
      ),
    },
    { id: 'school', header: 'School', cell: (item) => item.school ?? '—' },
    {
      id: 'status',
      header: 'Status',
      cell: (item) => (
        <Badge tone={STATUS_TEXT[item.status].tone} dot>
          {STATUS_TEXT[item.status].label}
        </Badge>
      ),
    },
    {
      id: 'origin',
      header: 'Origin',
      cell: (item) => (
        <span className={styles.stack}>
          <span>{ORIGIN_TEXT[item.origin]}</span>
          {item.sourceExam && <span className={styles.muted}>{item.sourceExam}</span>}
        </span>
      ),
    },
    { id: 'qualifiedAt', header: 'Qualified', cell: (item) => formatDate(item.qualifiedAt) },
    { id: 'expiresAt', header: 'Expires', cell: (item) => formatDate(item.expiresAt) },
    { id: 'usedAttempts', header: 'Attempts used', cell: (item) => item.usedAttempts },
  ];

  const actions = manage ? (
    <div className={styles.actions}>
      <Button
        variant="secondary"
        leadingIcon={<RefreshCw aria-hidden="true" />}
        loading={sync.isPending}
        onClick={runSync}
      >
        Sync from results
      </Button>
      <Button
        leadingIcon={<UserPlus aria-hidden="true" />}
        onClick={() => {
          setFailure(null);
          setNotice(null);
          setGranting(true);
        }}
      >
        Grant eligibility
      </Button>
    </div>
  ) : undefined;

  const change = (patch: Partial<typeof filters>) => {
    setFilters((current) => ({ ...current, page: 1, ...patch }));
  };

  return (
    <div className={styles.page}>
      <Link className={styles.back} to={EXAM_SCHEDULING_PATHS.detail(examId)}>
        <ArrowLeft aria-hidden="true" /> Back to the exam event
      </Link>
      <PageHeader
        title="Level eligibility"
        description="Students who may take this exam, from qualified results and exceptional grants."
        actions={actions}
      />
      {failure && (
        <Alert status="error" title={failure.title}>
          {failure.message}
        </Alert>
      )}
      {notice && (
        <Alert status="success" title="Sync finished">
          {notice}
        </Alert>
      )}
      {!manage && (
        <Alert status="info" title="View only">
          You can see who is eligible, but granting, withdrawing and syncing need the permission to
          manage exams.
        </Alert>
      )}
      <DataTable
        caption="Eligible students"
        hideCaption
        columns={columns}
        rows={[...(list.data?.items ?? [])]}
        getRowId={(item) => item.eligibilityId}
        getRowLabel={(item) => item.name}
        loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
        error={list.isError ? describeEligibilityFailure(list.error, 'load').message : false}
        onRetry={() => void list.refetch()}
        showColumnToggle={false}
        rowActions={
          manage
            ? (item) =>
                item.status === 'ELIGIBLE' || item.status === 'PENDING'
                  ? [
                      {
                        id: 'revoke',
                        label: 'Withdraw eligibility',
                        onSelect: () => {
                          setFailure(null);
                          setNotice(null);
                          setRevoking(item);
                        },
                      },
                    ]
                  : []
            : undefined
        }
        toolbar={
          <div className={styles.toolbar}>
            <TextInput
              label="Search"
              type="search"
              placeholder="Name or email"
              prefix={<Search aria-hidden="true" />}
              maxLength={100}
              value={searchText}
              onChange={(input) => {
                setSearchText(input.target.value);
                setFilters((current) => ({ ...current, page: 1 }));
              }}
            />
            <Select
              label="Status"
              options={STATUS_OPTIONS}
              value={filters.status}
              placeholder="All statuses"
              clearable
              onChange={(value) => {
                change({ status: value as EligibilityStatus | null });
              }}
            />
          </div>
        }
        pagination={
          list.data
            ? {
                page: filters.page,
                pageSize: filters.pageSize,
                totalItems: list.data.page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  setFilters((current) => ({ ...current, page: next }));
                },
                onPageSizeChange: (next) => {
                  change({ pageSize: next });
                },
              }
            : undefined
        }
        emptyState={
          <EmptyState
            icon={Users}
            title={filtered ? 'No students match' : 'Nobody is eligible yet'}
            description={
              filtered
                ? 'Try different filters.'
                : 'Students appear here once their previous level result is published and they qualified, or when you grant an eligibility.'
            }
          />
        }
      />
      {granting && (
        <GrantDialog
          examId={examId}
          onChanged={() => void list.refetch()}
          onClose={() => {
            setGranting(false);
          }}
        />
      )}
      {revoking && (
        <RevokeDialog
          examId={examId}
          item={revoking}
          onChanged={() => void list.refetch()}
          onClose={() => {
            setRevoking(null);
          }}
        />
      )}
    </div>
  );
}
