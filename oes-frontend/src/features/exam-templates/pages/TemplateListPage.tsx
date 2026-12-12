import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { LayoutTemplate, Plus, Search, SearchX } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { type DropdownItem } from '@/components/dropdowns';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { ConfirmDialog } from '@/components/modals/ConfirmDialog';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import {
  useCreateExamTemplateVersion,
  useExamTemplateOptions,
  useExamTemplates,
} from '@/hooks/use-exam-template-queries';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type ExamTemplateListQuery,
  type ExamTemplateSummary,
  type TemplateType,
} from '@/types/exam-templates';

import {
  EXAM_TEMPLATE_CONTRACT,
  EXAM_TEMPLATE_PATHS,
  NOT_AVAILABLE,
  PUBLICATION_ANCHOR,
} from '../access';
import { TemplateStatusBadge } from '../components/TemplateStatusBadge';
import { describeFailure } from '../failure-messages';
import {
  DEFAULT_QUERY,
  hasFilters,
  PAGE_SIZE_OPTIONS,
  readQuery,
  toSortField,
  writeQuery,
} from '../list-model';
import { formatDateTime, statusLabel, TYPE_LABEL } from '../template-labels';

import styles from '../ExamTemplates.module.css';

/** Every exam template of the organization; search, filters, sort and page live in the URL. */
export function TemplateListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const notify = useNotify();
  const available = EXAM_TEMPLATE_CONTRACT.browse;
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const templates = useExamTemplates(query, available);
  const options = useExamTemplateOptions(available);
  const newVersion = useCreateExamTemplateVersion();
  const [searchText, setSearchText] = useState(query.q);
  const debounced = useDebouncedValue(searchText);
  const [versionOf, setVersionOf] = useState<ExamTemplateSummary | null>(null);

  const update = (changes: Partial<ExamTemplateListQuery>, resetPage = true) => {
    setSearchParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
      replace: true,
    });
  };
  useEffect(() => {
    if (debounced !== query.q) update({ q: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debounced]);

  const filtered = hasFilters(query);
  const page = templates.data?.page;
  const loadError = templates.isError ? normalizeApiError(templates.error) : null;
  const clear = () => {
    setSearchText('');
    setSearchParams(writeQuery({ ...DEFAULT_QUERY, sort: query.sort }), { replace: true });
  };
  const createButton = (
    <span className={styles.stack}>
      <Button
        leadingIcon={<Plus aria-hidden="true" />}
        disabled={!EXAM_TEMPLATE_CONTRACT.create}
        onClick={() => void navigate(EXAM_TEMPLATE_PATHS.create)}
      >
        Create template
      </Button>
      {!EXAM_TEMPLATE_CONTRACT.create && <span className={styles.muted}>{NOT_AVAILABLE}</span>}
    </span>
  );

  const columns: DataTableColumn<ExamTemplateSummary>[] = [
    {
      id: 'name',
      header: 'Template',
      sortable: true,
      hideable: false,
      cell: (template) => (
        <span className={styles.stack}>
          <Link to={EXAM_TEMPLATE_PATHS.detail(template.id)} className={styles.name}>
            {template.name}
          </Link>
          <span className={styles.muted}>
            {String(template.sectionCount)} {template.sectionCount === 1 ? 'section' : 'sections'},{' '}
            {String(template.totalQuestions)} questions
          </span>
        </span>
      ),
    },
    { id: 'category', header: 'Category', cell: (template) => template.category.name },
    { id: 'level', header: 'Level', cell: (template) => template.level.name },
    { id: 'type', header: 'Type', cell: (template) => TYPE_LABEL[template.templateType] },
    {
      id: 'version',
      header: 'Version',
      cell: (template) => (
        <span className={styles.stack}>
          <span>Version {String(template.version)}</span>
          {template.publishedVersion !== null && template.publishedVersion !== template.version && (
            <span className={styles.muted}>
              Version {String(template.publishedVersion)} is published
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (template) => <TemplateStatusBadge status={template.status} />,
    },
    {
      id: 'createdAt',
      header: 'Created',
      sortable: true,
      cell: (template) => formatDateTime(template.createdAt),
    },
    {
      id: 'updatedAt',
      header: 'Last updated',
      sortable: true,
      cell: (template) => formatDateTime(template.updatedAt),
    },
  ];

  /** Only what the backend allows for the row and the contract supports is offered. */
  const rowActions = (template: ExamTemplateSummary): DropdownItem[] => {
    const allowed = template.allowedActions;
    const open = (hash = '') => {
      void navigate(`${EXAM_TEMPLATE_PATHS.detail(template.id)}${hash}`);
    };
    const publication = () => {
      open(`#${PUBLICATION_ANCHOR}`);
    };
    return [
      {
        id: 'open',
        label: allowed.edit && EXAM_TEMPLATE_CONTRACT.saveDraft ? 'Edit draft' : 'View',
        onSelect: () => {
          open();
        },
      },
      ...(allowed.validate && EXAM_TEMPLATE_CONTRACT.validate
        ? [{ id: 'validate', label: 'Validate', onSelect: publication }]
        : []),
      ...(allowed.publish && EXAM_TEMPLATE_CONTRACT.publish
        ? [{ id: 'publish', label: 'Publish', onSelect: publication }]
        : []),
      ...(allowed.createVersion && EXAM_TEMPLATE_CONTRACT.createVersion
        ? [
            {
              id: 'version',
              label: 'Create new version',
              onSelect: () => {
                setVersionOf(template);
              },
            },
          ]
        : []),
    ];
  };

  const header = (
    <PageHeader
      title="Exam templates"
      description="The structure an exam follows for a category and level: sections, question mix, duration, marking and passing criteria. Exams use a published version."
      actions={createButton}
    />
  );
  if (!available) {
    return (
      <div className={styles.page}>
        {header}
        <Alert status="info" title="Exam templates are not available yet">
          The template list is switched on once its API is agreed.
        </Alert>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      {header}
      <DataTable
        caption="Exam templates"
        hideCaption
        columns={columns}
        rows={[...(templates.data?.items ?? [])]}
        getRowId={(template) => template.id}
        getRowLabel={(template) => template.name}
        loading={templates.isPending || (templates.isPlaceholderData && templates.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view exam templates.'
              : 'The exam templates could not be loaded.'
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
                placeholder="Template name"
                prefix={<Search aria-hidden="true" />}
                maxLength={100}
                value={searchText}
                onChange={(event) => {
                  setSearchText(event.target.value);
                }}
              />
              <Select
                label="Category"
                options={(options.data?.categories ?? []).map((item) => ({
                  value: item.id,
                  label: item.name,
                }))}
                value={query.categoryId}
                placeholder="All categories"
                clearable
                onChange={(value) => {
                  update({ categoryId: value });
                }}
              />
              <Select
                label="Level"
                options={(options.data?.levels ?? []).map((item) => ({
                  value: item.id,
                  label: item.name,
                }))}
                value={query.examLevelId}
                placeholder="All levels"
                clearable
                onChange={(value) => {
                  update({ examLevelId: value });
                }}
              />
              <Select
                label="Type"
                options={(options.data?.templateTypes ?? []).map((type) => ({
                  value: type,
                  label: TYPE_LABEL[type],
                }))}
                value={query.templateType}
                placeholder="All types"
                clearable
                onChange={(value) => {
                  update({ templateType: value as TemplateType | null });
                }}
              />
              <Select
                label="Status"
                options={(options.data?.statuses ?? []).map((status) => ({
                  value: status,
                  label: statusLabel(status),
                }))}
                value={query.status}
                placeholder="All statuses"
                clearable
                onChange={(value) => {
                  update({ status: value });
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
              description="Try another name, or clear the filters."
              action={
                <Button variant="secondary" onClick={clear}>
                  Clear search and filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={LayoutTemplate}
              title="No exam templates yet"
              description="Create a template for a category and level, validate it against the question bank, then publish it."
              action={createButton}
            />
          )
        }
      />
      <ConfirmDialog
        open={versionOf !== null}
        title={`Create a new version of ${versionOf?.name ?? 'this template'}?`}
        description={`Version ${String(versionOf?.version ?? '')} stays published and unchanged. The new version starts as a draft copy of it.`}
        confirmLabel="Create new version"
        onConfirm={async () => {
          if (!versionOf) return;
          const draft = await newVersion.mutateAsync(versionOf.id);
          setVersionOf(null);
          notify.success(`Version ${String(draft.version)} was created as a draft.`, {
            title: 'New version created',
          });
          await navigate(EXAM_TEMPLATE_PATHS.detail(draft.id));
        }}
        onCancel={() => {
          setVersionOf(null);
        }}
        onError={(error) => {
          const failure = describeFailure(error, 'version');
          setVersionOf(null);
          notify.error(failure.message, { title: failure.title });
          if (failure.reload) void templates.refetch();
        }}
      />
    </div>
  );
}
