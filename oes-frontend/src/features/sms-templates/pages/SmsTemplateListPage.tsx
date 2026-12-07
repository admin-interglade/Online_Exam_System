import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { MessageSquareText, Plus, Search, SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { type DropdownItem } from '@/components/dropdowns';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useSmsTemplateOptions, useSmsTemplates } from '@/hooks/use-messaging-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type SmsTemplateListQuery, type SmsTemplateSummary } from '@/types/messaging';

import { type PendingStatusChange, StatusChangeDialog } from '../components/StatusChangeDialog';
import { TemplateStatusBadge } from '../components/TemplateStatusBadge';
import {
  DEFAULT_QUERY,
  hasFilters,
  PAGE_SIZE_OPTIONS,
  readQuery,
  STATUSES,
  toSortField,
  writeQuery,
} from '../list-model';
import { type ListReturnState, SMS_TEMPLATE_PATHS } from '../paths';
import { formatDateTime, orDash, person, STATUS_LABEL } from '../template-labels';

import styles from '../SmsTemplates.module.css';

const STATUS_OPTIONS = STATUSES.map((status) => ({ value: status, label: STATUS_LABEL[status] }));
const MANAGE = { allPermissions: ['message-templates:manage'] };

/** Every SMS template of the organization; search, filters, sort and page live in the URL. */
export function SmsTemplateListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const canManage = useAccess()(MANAGE);
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const templates = useSmsTemplates(query);
  const options = useSmsTemplateOptions();
  const [searchText, setSearchText] = useState(query.q);
  const debounced = useDebouncedValue(searchText);
  const [statusChange, setStatusChange] = useState<PendingStatusChange | null>(null);

  const update = (changes: Partial<SmsTemplateListQuery>, resetPage = true) => {
    setSearchParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
      replace: true,
    });
  };
  useEffect(() => {
    if (debounced !== query.q) update({ q: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debounced]);

  const returnState: ListReturnState = { listSearch: search };
  const filtered = hasFilters(query);
  const page = templates.data?.page;
  const loadError = templates.isError ? normalizeApiError(templates.error) : null;
  const clear = () => {
    setSearchText('');
    setSearchParams(writeQuery({ ...DEFAULT_QUERY, sort: query.sort }), { replace: true });
  };
  const create = () => void navigate(SMS_TEMPLATE_PATHS.create, { state: returnState });
  const createButton = canManage && (
    <Button leadingIcon={<Plus aria-hidden="true" />} onClick={create}>
      New template
    </Button>
  );

  const columns: DataTableColumn<SmsTemplateSummary>[] = [
    {
      id: 'templateName',
      header: 'Template',
      sortable: true,
      hideable: false,
      cell: (template) => (
        <Link
          to={SMS_TEMPLATE_PATHS.detail(template.id)}
          state={returnState}
          className={styles.name}
        >
          {template.templateName}
        </Link>
      ),
    },
    {
      id: 'eventType',
      header: 'Event type',
      sortable: true,
      cell: (template) => template.eventLabel,
    },
    { id: 'language', header: 'Language', cell: (template) => template.languageLabel },
    {
      id: 'dltTemplateId',
      header: 'DLT template ID',
      cell: (template) => orDash(template.dltTemplateId),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (template) => (
        <span className={styles.stack}>
          <TemplateStatusBadge status={template.status} />
          <span className={styles.muted}>
            Version {String(template.version)}
            {template.activeVersion !== null && template.activeVersion !== template.version
              ? ` · version ${String(template.activeVersion)} is active`
              : ''}
          </span>
        </span>
      ),
    },
    {
      id: 'createdAt',
      header: 'Created',
      sortable: true,
      cell: (template) => (
        <span className={styles.stack}>
          <span>{formatDateTime(template.createdAt)}</span>
          <span className={styles.muted}>{person(template.createdBy)}</span>
        </span>
      ),
    },
    {
      id: 'updatedAt',
      header: 'Last updated',
      sortable: true,
      cell: (template) => formatDateTime(template.updatedAt),
    },
  ];

  const rowActions = (template: SmsTemplateSummary): DropdownItem[] => [
    {
      id: 'view',
      label: 'View',
      onSelect: () => void navigate(SMS_TEMPLATE_PATHS.detail(template.id), { state: returnState }),
    },
    ...(canManage
      ? [
          {
            id: 'edit',
            label: 'Edit',
            onSelect: () =>
              void navigate(SMS_TEMPLATE_PATHS.edit(template.id), { state: returnState }),
          },
          ...(template.latestVersionStatus !== 'ACTIVE'
            ? [
                {
                  id: 'activate',
                  label: `Activate version ${String(template.version)}`,
                  onSelect: () => {
                    setStatusChange({ template, status: 'ACTIVE' });
                  },
                },
              ]
            : []),
          ...(template.activeVersion !== null
            ? [
                {
                  id: 'deactivate',
                  label: 'Deactivate',
                  tone: 'danger' as const,
                  onSelect: () => {
                    setStatusChange({ template, status: 'INACTIVE' });
                  },
                },
              ]
            : []),
        ]
      : []),
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="SMS templates"
        description="The wording of the SMS messages the portal sends for each event and language. New messages use the active version of a template."
        actions={createButton}
      />
      <DataTable
        caption="SMS templates"
        hideCaption
        columns={columns}
        rows={templates.data?.items ?? []}
        getRowId={(template) => template.id}
        getRowLabel={(template) => template.templateName}
        loading={templates.isPending || (templates.isPlaceholderData && templates.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view SMS templates.'
              : 'The SMS templates could not be loaded.'
            : false
        }
        onRetry={() => void templates.refetch()}
        sort={{ columnId: query.sort.field, direction: query.sort.direction }}
        onSortChange={(next) => {
          update({
            sort: next
              ? { field: toSortField(next.columnId), direction: next.direction }
              : DEFAULT_QUERY.sort,
          });
        }}
        pagination={
          page
            ? {
                page: query.page,
                pageSize: query.pageSize,
                totalItems: page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  update({ page: next }, false);
                },
                onPageSizeChange: (next) => {
                  update({ pageSize: next });
                },
              }
            : undefined
        }
        rowActions={rowActions}
        toolbar={
          <div className={styles.page}>
            <div className={styles.toolbar}>
              <TextInput
                label="Search"
                type="search"
                placeholder="Template name, text or DLT template ID"
                prefix={<Search aria-hidden="true" />}
                maxLength={100}
                value={searchText}
                onChange={(event) => {
                  setSearchText(event.target.value);
                }}
              />
              <Select
                label="Event type"
                options={(options.data?.eventTypes ?? []).map((event) => ({
                  value: event.code,
                  label: event.label,
                }))}
                value={query.eventType}
                placeholder="All event types"
                clearable
                onChange={(value) => {
                  update({ eventType: value });
                }}
              />
              <Select
                label="Language"
                options={(options.data?.languages ?? []).map((language) => ({
                  value: language.code,
                  label: language.label,
                }))}
                value={query.language}
                placeholder="All languages"
                clearable
                onChange={(value) => {
                  update({ language: value });
                }}
              />
              <Select
                label="Status"
                options={STATUS_OPTIONS}
                value={query.status}
                placeholder="All statuses"
                clearable
                onChange={(value) => {
                  update({ status: value as SmsTemplateListQuery['status'] });
                }}
              />
            </div>
            <div className={styles.toolbarFooter}>
              <span className={styles.muted} role="status">
                {page
                  ? `${page.totalItems.toLocaleString('en-IN')} ${page.totalItems === 1 ? 'template' : 'templates'}${filtered ? ' match' : ''}`
                  : ''}
              </span>
              {filtered && (
                <Button variant="link" onClick={clear}>
                  Clear search and filters
                </Button>
              )}
            </div>
          </div>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No templates match"
              description="Try a different search or clear the filters."
              action={
                <Button variant="secondary" onClick={clear}>
                  Clear search and filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={MessageSquareText}
              title="No SMS templates yet"
              description="An event sends an SMS only when it has an active template."
              action={createButton || undefined}
            />
          )
        }
      />
      <StatusChangeDialog
        pending={statusChange}
        onClose={() => {
          setStatusChange(null);
        }}
      />
    </div>
  );
}
