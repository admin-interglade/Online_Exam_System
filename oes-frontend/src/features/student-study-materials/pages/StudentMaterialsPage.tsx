import { useEffect, useMemo, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { BookOpen, Search, SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Skeleton } from '@/components/loaders/Skeleton';
import { DIFFICULTY_LABEL, TYPE_LABEL } from '@/constants/study-materials';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useStudentMaterials } from '@/hooks/use-study-material-queries';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type CodedOption,
  type MaterialDifficulty,
  type MaterialType,
  type Named,
  type StudentMaterialQuery,
} from '@/types/study-materials';

import { MaterialCard } from '../components/MaterialCard';
import { DEFAULT_QUERY, hasFilters, readQuery, SEARCH_LIMIT, writeQuery } from '../list-model';
import { type ListReturnState } from '../paths';

import styles from '../StudentStudyMaterials.module.css';

const named = (items: readonly Named[]) =>
  items.map((item) => ({ value: item.id, label: item.name }));
const coded = <T extends string>(items: readonly CodedOption<T>[], labels: Record<T, string>) =>
  items.map((item) => ({ value: item.code, label: item.label ?? labels[item.code] }));

/** The study material library: filter by level, category, section, topic, difficulty and type. */
export function StudentMaterialsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const materials = useStudentMaterials(query);
  const [text, setText] = useState(query.search);
  const debounced = useDebouncedValue(text);

  const update = (changes: Partial<StudentMaterialQuery>, resetPage = true) => {
    setSearchParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
      replace: true,
    });
  };
  useEffect(() => {
    if (debounced !== query.search) update({ search: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debounced]);

  const filters = materials.data?.filters;
  const topics = filters?.sections.find((item) => item.id === query.sectionId)?.topics ?? [];
  const filtered = hasFilters(query);
  const returnState: ListReturnState = { listSearch: search };
  const clear = () => {
    setText('');
    setSearchParams(writeQuery(DEFAULT_QUERY), { replace: true });
  };

  let body;
  if (materials.isPending) {
    body = (
      <div aria-busy="true" aria-label="Loading study materials">
        <Skeleton height="var(--size-dashboard-card-min)" />
      </div>
    );
  } else if (materials.isError) {
    body = (
      <ErrorState
        title="The study materials could not be loaded"
        message={
          normalizeApiError(materials.error).kind === 'forbidden'
            ? 'You do not have permission to view study materials.'
            : undefined
        }
        onRetry={() => void materials.refetch()}
        retrying={materials.isFetching}
      />
    );
  } else if (materials.data.items.length === 0) {
    body = filtered ? (
      <EmptyState
        icon={SearchX}
        title="No study materials match"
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
        description="Materials for your level will appear here when they are published."
      />
    );
  } else {
    const { items, page } = materials.data;
    body = (
      <>
        <ul className={styles.cards} aria-label="Study materials">
          {items.map((material) => (
            <li key={material.id}>
              <MaterialCard material={material} returnState={returnState} />
            </li>
          ))}
        </ul>
        <Pagination
          page={query.page}
          pageSize={query.pageSize}
          totalItems={page.totalItems}
          onPageChange={(next) => {
            update({ page: next }, false);
          }}
        />
      </>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        title="Study materials"
        description="Worksheets, PDFs, videos and articles to help you practise."
      />
      <section aria-label="Search and filters" className={styles.page}>
        <div className={styles.filters}>
          <TextInput
            label="Search"
            type="search"
            placeholder="Title or description"
            prefix={<Search aria-hidden="true" />}
            maxLength={SEARCH_LIMIT}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
          <Select
            label="Level"
            options={named(filters?.levels ?? [])}
            value={query.levelId}
            placeholder="All levels"
            clearable
            onChange={(value) => {
              update({ levelId: value });
            }}
          />
          <Select
            label="Category"
            options={named(filters?.categories ?? [])}
            value={query.categoryId}
            placeholder="All categories"
            clearable
            onChange={(value) => {
              update({ categoryId: value });
            }}
          />
          <Select
            label="Section"
            options={named(filters?.sections ?? [])}
            value={query.sectionId}
            placeholder="All sections"
            clearable
            onChange={(value) => {
              update({ sectionId: value, topicId: null });
            }}
          />
          <Select
            label="Topic"
            options={named(topics)}
            value={query.topicId}
            placeholder={query.sectionId ? 'All topics' : 'Choose a section first'}
            disabled={query.sectionId === null}
            clearable
            onChange={(value) => {
              update({ topicId: value });
            }}
          />
          <Select
            label="Difficulty"
            options={coded(filters?.difficulties ?? [], DIFFICULTY_LABEL)}
            value={query.difficulty}
            placeholder="Any difficulty"
            clearable
            onChange={(value) => {
              update({ difficulty: value as MaterialDifficulty | null });
            }}
          />
          <Select
            label="Type"
            options={coded(filters?.types ?? [], TYPE_LABEL)}
            value={query.type}
            placeholder="All types"
            clearable
            onChange={(value) => {
              update({ type: value as MaterialType | null });
            }}
          />
        </div>
        <div className={styles.filterFooter}>
          <span className={styles.muted} role="status">
            {materials.data
              ? `${materials.data.page.totalItems.toLocaleString('en')} ${materials.data.page.totalItems === 1 ? 'material' : 'materials'}${filtered ? ' match' : ''}`
              : ''}
          </span>
          {filtered && (
            <Button variant="link" onClick={clear}>
              Clear search and filters
            </Button>
          )}
        </div>
      </section>
      {body}
    </div>
  );
}
