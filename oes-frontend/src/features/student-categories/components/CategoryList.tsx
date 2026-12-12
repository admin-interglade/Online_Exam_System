import { useState } from 'react';
import { Layers } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { type DropdownItem } from '@/components/dropdowns/types';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useStudentCategories } from '@/hooks/use-student-category-queries';
import { type CategoryStatus, type StudentCategory } from '@/types/student-categories';

import {
  CATEGORY_STATUS_TEXT,
  cutoffText,
  GRADE_OPTIONS,
  MAX_CATEGORY_AGE,
  rangeText,
} from '../category-form-model';

import styles from '../StudentCategories.module.css';

const PAGE_SIZES = [10, 25, 50] as const;
const STATUS_OPTIONS = (Object.keys(CATEGORY_STATUS_TEXT) as CategoryStatus[]).map((value) => ({
  value,
  label: CATEGORY_STATUS_TEXT[value].label,
}));

const COLUMNS: DataTableColumn<StudentCategory>[] = [
  { id: 'name', header: 'Category name', hideable: false, cell: (category) => category.name },
  { id: 'code', header: 'Code', cell: (category) => category.code },
  { id: 'ages', header: 'Ages', cell: (category) => rangeText(category.minAge, category.maxAge) },
  {
    id: 'grades',
    header: 'Grades',
    cell: (category) => rangeText(category.minGrade, category.maxGrade),
  },
  {
    id: 'cutoff',
    header: 'Age cut-off date',
    defaultHidden: true,
    cell: (category) => cutoffText(category.ageCutoffDate),
  },
  { id: 'priority', header: 'Priority', align: 'end', cell: (category) => category.priority },
  {
    id: 'status',
    header: 'Status',
    cell: (category) => (
      <Badge tone={CATEGORY_STATUS_TEXT[category.status].tone}>
        {CATEGORY_STATUS_TEXT[category.status].label}
      </Badge>
    ),
  },
  { id: 'exams', header: 'Exams', align: 'end', cell: (category) => category.examCount },
  { id: 'students', header: 'Students', align: 'end', cell: (category) => category.studentCount },
];

export interface CategoryListProps {
  /** Row actions; omitted for admins who may only view. */
  actions?: (category: StudentCategory) => DropdownItem[];
}

/** Every category (active and inactive) from `/admin/student-categories`, filtered on the server. */
export function CategoryList({ actions }: CategoryListProps) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<CategoryStatus | null>(null);
  const [grade, setGrade] = useState<string | null>(null);
  const [age, setAge] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[1]);
  const q = useDebouncedValue(search.trim());
  const ageValid = /^\d{1,3}$/.test(age.trim()) && Number(age) <= MAX_CATEGORY_AGE;
  const ageError = age.trim() !== '' && !ageValid ? 'Enter an age from 0 to 100.' : undefined;

  const categories = useStudentCategories({
    page,
    pageSize,
    ...(q ? { q } : {}),
    ...(status ? { status } : {}),
    ...(grade ? { grade: Number(grade) } : {}),
    ...(ageValid ? { age: Number(age) } : {}),
  });
  const filtered = q !== '' || status !== null || grade !== null || ageValid;

  const loadError = categories.isError
    ? categories.error.kind === 'forbidden'
      ? 'You do not have permission to view student categories.'
      : 'The student categories could not be loaded.'
    : false;

  const resetPage = <T,>(apply: (value: T) => void) => {
    return (value: T) => {
      apply(value);
      setPage(1);
    };
  };

  return (
    <DataTable
      caption="Student categories"
      columns={COLUMNS}
      rows={categories.data?.items ?? []}
      getRowId={(category) => category.id}
      getRowLabel={(category) => category.name}
      loading={categories.isPending}
      error={loadError}
      onRetry={() => void categories.refetch()}
      {...(actions ? { rowActions: actions } : {})}
      pagination={{
        page,
        pageSize,
        totalItems: categories.data?.page.totalItems ?? 0,
        pageSizeOptions: PAGE_SIZES,
        onPageChange: setPage,
        onPageSizeChange: resetPage(setPageSize),
      }}
      toolbar={
        <div className={styles.toolbar}>
          <TextInput
            label="Search by name or code"
            type="search"
            value={search}
            maxLength={100}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
          <Select
            label="Status"
            options={STATUS_OPTIONS}
            value={status}
            placeholder="All statuses"
            clearable
            onChange={resetPage((value: string | null) => {
              setStatus(value as CategoryStatus | null);
            })}
          />
          <Select
            label="Grade"
            options={GRADE_OPTIONS}
            value={grade}
            placeholder="All grades"
            clearable
            onChange={resetPage(setGrade)}
          />
          <TextInput
            label="Age"
            inputMode="numeric"
            value={age}
            error={ageError}
            onChange={(event) => {
              setAge(event.target.value);
              setPage(1);
            }}
          />
        </div>
      }
      emptyState={
        <EmptyState
          icon={Layers}
          title={filtered ? 'No categories match' : 'No categories yet'}
          description={
            filtered ? 'Change or clear the filters.' : 'Create a category to place students.'
          }
        />
      }
    />
  );
}
