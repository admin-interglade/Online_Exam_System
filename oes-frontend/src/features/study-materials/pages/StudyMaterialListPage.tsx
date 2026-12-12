import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { BookOpen, Plus, SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useMaterialOptions, useMaterials } from '@/hooks/use-study-material-queries';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type LifecycleAction,
  type MaterialAction,
  type MaterialListQuery,
} from '@/types/study-materials';

import { materialColumns } from '../components/material-columns';
import { type ActionTarget, MaterialActionDialog } from '../components/MaterialActionDialog';
import { MaterialFilters } from '../components/MaterialFilters';
import {
  DEFAULT_QUERY,
  hasFilters,
  PAGE_SIZE_OPTIONS,
  readQuery,
  toSortField,
  writeQuery,
} from '../list-model';
import { type ListReturnState, STUDY_MATERIAL_PATHS } from '../paths';

import styles from '../StudyMaterials.module.css';

const LIFECYCLE: ReadonlyArray<{
  action: LifecycleAction;
  allowed: MaterialAction;
  label: string;
}> = [
  { action: 'publish', allowed: 'PUBLISH', label: 'Publish' },
  { action: 'unpublish', allowed: 'UNPUBLISH', label: 'Unpublish' },
  { action: 'archive', allowed: 'ARCHIVE', label: 'Archive' },
  { action: 'restore', allowed: 'RESTORE', label: 'Restore' },
];

/** The library: search, filters, sort and page live in the URL. */
export function StudyMaterialListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const can = useAccess();
  const canManage = can({ allPermissions: ['study-materials:manage'] });
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const materials = useMaterials(query);
  const options = useMaterialOptions();
  const [text, setText] = useState(query.search);
  const debounced = useDebouncedValue(text);
  const [target, setTarget] = useState<ActionTarget | null>(null);

  const update = (changes: Partial<MaterialListQuery>, resetPage = true) => {
    setSearchParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
      replace: true,
    });
  };
  useEffect(() => {
    if (debounced !== query.search) update({ search: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debounced]);

  const returnState: ListReturnState = { listSearch: search };
  const filtered = hasFilters(query);
  const page = materials.data?.page;
  const loadError = materials.isError ? normalizeApiError(materials.error) : null;
  const clear = () => {
    setText('');
    setSearchParams(writeQuery({ ...DEFAULT_QUERY, sort: query.sort }), { replace: true });
  };
  const open = (path: string) => void navigate(path, { state: returnState });

  return (
    <div className={styles.page}>
      <PageHeader
        title="Study materials"
        description="The library of PDFs, worksheets, videos and articles for students."
        actions={
          canManage ? (
            <Button
              leadingIcon={<Plus aria-hidden="true" />}
              onClick={() => void navigate(STUDY_MATERIAL_PATHS.create, { state: returnState })}
            >
              New material
            </Button>
          ) : undefined
        }
      />
      <DataTable
        caption="Study materials"
        hideCaption
        columns={materialColumns(returnState)}
        rows={materials.data?.items ?? []}
        getRowId={(item) => item.id}
        getRowLabel={(item) => item.title}
        loading={materials.isPending || (materials.isPlaceholderData && materials.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view study materials.'
              : loadError.kind === 'validation'
                ? 'The server did not accept these filters. Clear them and try again.'
                : 'The study materials could not be loaded.'
            : false
        }
        onRetry={() => void materials.refetch()}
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
        rowActions={(item) => [
          {
            id: 'view',
            label: 'View and preview',
            onSelect: () => {
              open(STUDY_MATERIAL_PATHS.detail(item.id));
            },
          },
          // Only what the server lists in allowedActions is offered.
          ...(item.allowedActions.includes('EDIT')
            ? [
                {
                  id: 'edit',
                  label: 'Edit',
                  onSelect: () => {
                    open(STUDY_MATERIAL_PATHS.edit(item.id));
                  },
                },
              ]
            : []),
          ...LIFECYCLE.filter((entry) => item.allowedActions.includes(entry.allowed)).map(
            (entry) => ({
              id: entry.action,
              label: entry.label,
              onSelect: () => {
                setTarget({ id: item.id, title: item.title, action: entry.action });
              },
            }),
          ),
        ]}
        toolbar={
          <div className={styles.page}>
            <MaterialFilters
              query={query}
              options={options.data}
              text={text}
              onText={setText}
              onChange={update}
            />
            <div className={styles.toolbarFooter}>
              <span className={styles.muted} role="status">
                {page
                  ? `${page.totalItems.toLocaleString('en')} ${page.totalItems === 1 ? 'material' : 'materials'}${filtered ? ' match' : ''}`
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
              title="No materials match"
              description="Try fewer filters or a different search."
              action={
                <Button variant="secondary" onClick={clear}>
                  Clear search and filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={BookOpen}
              title="No study materials yet"
              description="Add a PDF, worksheet, video or article for students."
              action={
                canManage ? (
                  <Button onClick={() => void navigate(STUDY_MATERIAL_PATHS.create)}>
                    New material
                  </Button>
                ) : undefined
              }
            />
          )
        }
      />
      <MaterialActionDialog
        target={target}
        onClose={() => {
          setTarget(null);
        }}
      />
    </div>
  );
}
