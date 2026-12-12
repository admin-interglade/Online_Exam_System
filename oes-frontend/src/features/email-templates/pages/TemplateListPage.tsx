import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { MailPlus, Plus, Search, SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { type DropdownItem } from '@/components/dropdowns';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useEmailTemplateOptions, useEmailTemplates } from '@/hooks/use-email-queries';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type EmailTemplateListQuery,
  type EmailTemplateSummary,
  type PreviewRequest,
} from '@/types/email';

import { PreviewDialog } from '../components/PreviewDialog';
import { type PendingStatusChange, StatusChangeDialog } from '../components/StatusChangeDialog';
import { TemplateStatusBadge } from '../components/TemplateStatusBadge';
import { TestEmailDialog, type TestEmailTarget } from '../components/TestEmailDialog';
import {
  DEFAULT_QUERY,
  hasFilters,
  PAGE_SIZE_OPTIONS,
  readQuery,
  toSortField,
  writeQuery,
} from '../list-model';
import { EMAIL_TEMPLATE_PATHS, type ListReturnState } from '../paths';
import { formatDateTime, person, STATUS_LABEL } from '../template-labels';

import styles from '../EmailTemplates.module.css';

const STATUS_OPTIONS = (['DRAFT', 'ACTIVE', 'INACTIVE'] as const).map((status) => ({
  value: status,
  label: STATUS_LABEL[status],
}));
const MANAGE = { allPermissions: ['email-templates:manage'] };

/** Every email template of the organization; search, filters, sort and page live in the URL. */
export function TemplateListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const canManage = useAccess()(MANAGE);
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const templates = useEmailTemplates(query);
  const options = useEmailTemplateOptions();
  const [searchText, setSearchText] = useState(query.q);
  const debounced = useDebouncedValue(searchText);
  const [preview, setPreview] = useState<{ request: PreviewRequest; name: string } | null>(null);
  const [testTarget, setTestTarget] = useState<TestEmailTarget | null>(null);
  const [statusChange, setStatusChange] = useState<PendingStatusChange | null>(null);

  const update = (changes: Partial<EmailTemplateListQuery>, resetPage = true) => {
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
  const create = () => void navigate(EMAIL_TEMPLATE_PATHS.create, { state: returnState });
  const createButton = canManage && (
    <Button leadingIcon={<Plus aria-hidden="true" />} onClick={create}>
      New template
    </Button>
  );

  const columns: DataTableColumn<EmailTemplateSummary>[] = [
    {
      id: 'templateName',
      header: 'Template',
      sortable: true,
      hideable: false,
      cell: (template) => (
        <span className={styles.stack}>
          <Link
            to={EMAIL_TEMPLATE_PATHS.detail(template.id)}
            state={returnState}
            className={styles.name}
          >
            {template.templateName}
          </Link>
          <span className={styles.muted}>{template.eventLabel}</span>
        </span>
      ),
    },
    { id: 'language', header: 'Language', cell: (template) => template.languageLabel },
    {
      id: 'version',
      header: 'Version',
      cell: (template) => (
        <span className={styles.stack}>
          <span>Version {String(template.version)}</span>
          {template.activeVersion !== null && template.activeVersion !== template.version && (
            <span className={styles.muted}>Version {String(template.activeVersion)} is active</span>
          )}
        </span>
      ),
    },
    { id: 'subject', header: 'Subject', cell: (template) => template.subject },
    {
      id: 'status',
      header: 'Status',
      cell: (template) => <TemplateStatusBadge status={template.status} />,
    },
    { id: 'createdBy', header: 'Created by', cell: (template) => person(template.createdBy) },
    {
      id: 'updatedAt',
      header: 'Last updated',
      sortable: true,
      cell: (template) => formatDateTime(template.updatedAt),
    },
  ];

  const rowActions = (template: EmailTemplateSummary): DropdownItem[] => [
    {
      id: 'view',
      label: 'View',
      onSelect: () =>
        void navigate(EMAIL_TEMPLATE_PATHS.detail(template.id), { state: returnState }),
    },
    ...(canManage
      ? [
          {
            id: 'edit',
            label: 'Edit',
            onSelect: () =>
              void navigate(EMAIL_TEMPLATE_PATHS.edit(template.id), { state: returnState }),
          },
        ]
      : []),
    {
      id: 'preview',
      label: 'Preview',
      onSelect: () => {
        setPreview({
          request: { kind: 'saved', templateId: template.id },
          name: template.templateName,
        });
      },
    },
    ...(canManage
      ? [
          {
            id: 'test',
            label: 'Send test email',
            onSelect: () => {
              setTestTarget(template);
            },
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
    {
      id: 'versions',
      label: 'Version history',
      onSelect: () =>
        void navigate(EMAIL_TEMPLATE_PATHS.versions(template.id), { state: returnState }),
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Email templates"
        description="The wording of the emails the portal sends for each event and language. New emails use the active version of a template."
        actions={createButton}
      />
      <DataTable
        caption="Email templates"
        hideCaption
        columns={columns}
        rows={templates.data?.items ?? []}
        getRowId={(template) => template.id}
        getRowLabel={(template) => template.templateName}
        loading={templates.isPending || (templates.isPlaceholderData && templates.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view email templates.'
              : 'The email templates could not be loaded.'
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
                placeholder="Template name or subject"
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
                  update({ status: value as EmailTemplateListQuery['status'] });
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
              description="Try another name or subject, or clear the filters."
              action={
                <Button variant="secondary" onClick={clear}>
                  Clear search and filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={MailPlus}
              title="No email templates yet"
              description="Create a template for an event type and language, then activate it so the portal can send that email."
              action={createButton || undefined}
            />
          )
        }
      />
      <PreviewDialog
        request={preview?.request ?? null}
        name={preview?.name ?? ''}
        onClose={() => {
          setPreview(null);
        }}
      />
      <TestEmailDialog
        target={testTarget}
        onClose={() => {
          setTestTarget(null);
        }}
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
