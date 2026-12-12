import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Award, Search } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Checkbox } from '@/components/inputs/Checkbox';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useAdminCertificates, useSignedDownload } from '@/hooks/use-certificates';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type AdminCertificate,
  type AdminCertificateQuery,
  type CertificateStatus,
  type CertificateType,
} from '@/types/certificates';

import { CERTIFICATES_MANAGE } from '../access';
import { adminDownloadLink } from '../admin-download';
import {
  downloadErrorText,
  formatDate,
  GENERATION_META,
  LEVEL_OPTIONS,
  PAGE_SIZE_OPTIONS,
  STATUS_META,
  STATUS_OPTIONS,
  TYPE_LABELS,
  TYPE_OPTIONS,
} from '../certificate-model';
import { AdminTabs } from '../components/AdminTabs';
import {
  type CertificateAction,
  CertificateActionDialog,
} from '../components/CertificateActionDialog';
import { CERTIFICATE_PATHS } from '../paths';

import styles from '../Certificates.module.css';

type Filters = Omit<AdminCertificateQuery, 'q' | 'examCycle'>;

/**
 * Admin → Certificate Management → Issued Certificates: search, filters, generation failures and
 * the actions the admin's permissions allow. Statuses shown are always the server's.
 */
export function IssuedCertificatesPage() {
  const can = useAccess();
  const manage = can(CERTIFICATES_MANAGE);
  const navigate = useNavigate();
  const [filters, setFilters] = useState<Filters>({
    level: null,
    certificateType: null,
    status: null,
    failedOnly: false,
    page: 1,
    pageSize: PAGE_SIZE_OPTIONS[0],
  });
  const [searchText, setSearchText] = useState('');
  const [cycleText, setCycleText] = useState('');
  const q = useDebouncedValue(searchText).trim();
  const examCycle = useDebouncedValue(cycleText).trim();
  const query = useMemo<AdminCertificateQuery>(
    () => ({ ...filters, q, examCycle }),
    [filters, q, examCycle],
  );
  const list = useAdminCertificates(query);
  const [acting, setActing] = useState<{
    action: CertificateAction;
    item: AdminCertificate;
  } | null>(null);
  const { download, pendingKey, error, clearError } = useSignedDownload(adminDownloadLink);
  const filtered =
    q !== '' ||
    examCycle !== '' ||
    filters.level !== null ||
    filters.certificateType !== null ||
    filters.status !== null ||
    filters.failedOnly;

  const change = (patch: Partial<Filters>) => {
    setFilters((current) => ({ ...current, page: 1, ...patch }));
  };

  const columns: DataTableColumn<AdminCertificate>[] = [
    {
      id: 'certificate',
      header: 'Certificate ID',
      hideable: false,
      cell: (item) => (
        <Link className={styles.code} to={CERTIFICATE_PATHS.detail(item.certificateId)}>
          {item.certificateId}
        </Link>
      ),
    },
    {
      id: 'student',
      header: 'Student',
      cell: (item) => (
        <span className={styles.stack}>
          <span className={styles.name}>{item.student.name}</span>
          {item.student.schoolName && (
            <span className={styles.muted}>{item.student.schoolName}</span>
          )}
        </span>
      ),
    },
    {
      id: 'exam',
      header: 'Exam',
      cell: (item) => (
        <span className={styles.stack}>
          <span>{item.examName}</span>
          <span className={styles.muted}>
            {item.levelName}
            {item.examCycle ? ` · ${item.examCycle}` : ''}
          </span>
        </span>
      ),
    },
    { id: 'type', header: 'Type', cell: (item) => TYPE_LABELS[item.certificateType] },
    { id: 'issued', header: 'Issued', cell: (item) => formatDate(item.issuedAt) },
    {
      id: 'status',
      header: 'Status',
      cell: (item) => (
        <span className={styles.stack}>
          <Badge tone={STATUS_META[item.status].tone} dot>
            {STATUS_META[item.status].label}
          </Badge>
          {item.generation &&
            (item.generation.status === 'FAILED' || item.generation.status === 'DEAD') && (
              <Badge tone={GENERATION_META[item.generation.status].tone}>
                {GENERATION_META[item.generation.status].label}
              </Badge>
            )}
          {item.outdatedResult && <span className={styles.muted}>Result re-evaluated</span>}
        </span>
      ),
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Certificate management"
        description="Certificates issued from published results. Revoked and replaced certificates stay on record."
      />
      <AdminTabs />
      {error && (
        <Alert status="error" title="Download failed" onDismiss={clearError}>
          {downloadErrorText(error)}
        </Alert>
      )}
      <DataTable
        caption="Issued certificates"
        hideCaption
        columns={columns}
        rows={[...(list.data?.items ?? [])]}
        getRowId={(item) => item.certificateId}
        getRowLabel={(item) => `${item.certificateId} ${item.student.name}`}
        loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
        error={list.isError ? normalizeApiError(list.error).userMessage : false}
        onRetry={() => void list.refetch()}
        showColumnToggle={false}
        rowActions={(item) => [
          {
            id: 'view',
            label: 'View details',
            onSelect: () => void navigate(CERTIFICATE_PATHS.detail(item.certificateId)),
          },
          ...(item.issuedAt !== null && pendingKey === null
            ? [
                {
                  id: 'download',
                  label: 'Download PDF',
                  onSelect: () => void download(item.certificateId, item.certificateId),
                },
              ]
            : []),
          ...(manage && (item.status === 'ISSUED' || item.status === 'GENERATING')
            ? [
                {
                  id: 'regenerate',
                  label: item.status === 'GENERATING' ? 'Retry generation' : 'Regenerate',
                  onSelect: () => setActing({ action: 'regenerate', item }),
                },
                {
                  id: 'revoke',
                  label: 'Revoke',
                  onSelect: () => setActing({ action: 'revoke', item }),
                },
              ]
            : []),
        ]}
        toolbar={
          <div className={styles.toolbar}>
            <TextInput
              label="Search"
              type="search"
              placeholder="Certificate ID or student name"
              prefix={<Search aria-hidden="true" />}
              maxLength={100}
              value={searchText}
              onChange={(event) => {
                setSearchText(event.target.value);
                change({});
              }}
            />
            <Select
              label="Level"
              options={LEVEL_OPTIONS}
              value={filters.level}
              placeholder="All levels"
              clearable
              onChange={(value) => change({ level: value })}
            />
            <TextInput
              label="Exam cycle"
              placeholder="2026-27"
              maxLength={20}
              value={cycleText}
              onChange={(event) => {
                setCycleText(event.target.value);
                change({});
              }}
            />
            <Select
              label="Type"
              options={TYPE_OPTIONS}
              value={filters.certificateType}
              placeholder="All types"
              clearable
              onChange={(value) => change({ certificateType: value as CertificateType | null })}
            />
            <Select
              label="Status"
              options={STATUS_OPTIONS}
              value={filters.status}
              placeholder="All statuses"
              clearable
              onChange={(value) => change({ status: value as CertificateStatus | null })}
            />
            <Checkbox
              label="Generation failures only"
              checked={filters.failedOnly}
              onChange={(event) => change({ failedOnly: event.target.checked })}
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
                onPageSizeChange: (next) => change({ pageSize: next }),
              }
            : undefined
        }
        emptyState={
          <EmptyState
            icon={Award}
            title={filtered ? 'No certificates match' : 'No certificates yet'}
            description={
              filtered
                ? 'Try different filters.'
                : 'Certificates are created automatically once results are published.'
            }
          />
        }
      />
      {acting && (
        <CertificateActionDialog
          action={acting.action}
          certificate={acting.item}
          onChanged={() => void list.refetch()}
          onClose={() => setActing(null)}
        />
      )}
    </div>
  );
}
