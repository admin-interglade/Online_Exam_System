import { useState } from 'react';
import { Layers } from 'lucide-react';

import { EmptyState } from '@/components/feedback/EmptyState';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useExamCategories } from '@/hooks/use-public-site-queries';
import { type ExamCategory } from '@/types/public-site';

import styles from '../StudentCategories.module.css';

const COLUMNS: DataTableColumn<ExamCategory>[] = [
  { id: 'name', header: 'Category name', hideable: false, cell: (category) => category.name },
  { id: 'appliesTo', header: 'Ages and grades', cell: (category) => category.appliesTo },
];

/**
 * The categories the backend currently offers to students. This is the only confirmed category
 * source: it returns active categories, with the age and grade ranges as one description. It
 * has no status field, so no status is shown per row (and none is inferred from any exam).
 */
export function CategoryList() {
  const categories = useExamCategories();
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const rows = (categories.data ?? []).filter(
    (category) => term === '' || category.name.toLowerCase().includes(term),
  );

  const loadError = categories.isError
    ? categories.error.kind === 'forbidden'
      ? 'You do not have permission to view student categories.'
      : 'The student categories could not be loaded.'
    : false;

  return (
    <DataTable
      caption="Student categories currently offered to students"
      columns={COLUMNS}
      rows={rows}
      getRowId={(category) => category.id}
      getRowLabel={(category) => category.name}
      loading={categories.isPending}
      error={loadError}
      onRetry={() => void categories.refetch()}
      showColumnToggle={false}
      toolbar={
        <div className={styles.toolbar}>
          <TextInput
            label="Search by category name"
            type="search"
            value={search}
            maxLength={100}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        </div>
      }
      emptyState={
        <EmptyState
          icon={Layers}
          title={term ? 'No categories match' : 'No active categories'}
          description={
            term
              ? 'Try a different category name.'
              : 'No category is currently offered to students.'
          }
        />
      }
    />
  );
}
