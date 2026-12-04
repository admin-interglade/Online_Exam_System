import { type ReactNode, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { Award, BarChart3, ClipboardList, FileDown } from 'lucide-react';

import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import {
  useQualifiedStudents,
  useSchoolResults,
  useSchoolResultsOptions,
} from '@/hooks/use-school-results-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { reportFilters, sortParam } from '@/services/school-results/school-results-service';
import { type SchoolResultsFilters, type SchoolResultsOptions } from '@/types/school-results';

import { ExportButtons } from './components/ExportButtons';
import { ExportsView } from './components/ExportsView';
import { ResultsFilterBar } from './components/ResultsFilterBar';
import { ResultsTable } from './components/ResultsTable';
import { SectionPerformanceView } from './components/SectionPerformanceView';
import {
  countActiveFilters,
  DEFAULT_SORT,
  NO_FILTERS,
  readState,
  type ResultsState,
  type ResultsView,
  writeState,
} from './results-model';

import styles from './SchoolResults.module.css';

function SectionHeader({
  title,
  note,
  actions,
}: {
  title: string;
  note: string;
  actions?: ReactNode;
}) {
  return (
    <div className={styles.sectionHeader}>
      <div className={styles.stack}>
        <h2 className={styles.sectionTitle}>{title}</h2>
        <p className={styles.muted}>{note}</p>
      </div>
      {actions}
    </div>
  );
}

function Report({ options }: { options: SchoolResultsOptions }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const state = useMemo(() => readState(searchParams), [searchParams]);
  const { filters, view } = state;
  const filtered = countActiveFilters(filters) > 0;

  const go = (next: Partial<ResultsState>) => {
    setSearchParams(writeState({ ...state, ...next }), { replace: true });
  };
  const applyFilters = (next: SchoolResultsFilters) => {
    go({ filters: next, page: 1 });
  };
  const showExports = () => {
    go({ view: 'exports', page: 1 });
  };

  const resultsParams = useMemo(
    () => ({
      ...reportFilters('RESULTS', filters),
      page: state.page,
      pageSize: state.pageSize,
      sort: sortParam(state.sort),
    }),
    [filters, state.page, state.pageSize, state.sort],
  );
  const qualifiedParams = useMemo(
    () => ({
      ...reportFilters('QUALIFIED_STUDENTS', filters),
      page: state.page,
      pageSize: state.pageSize,
    }),
    [filters, state.page, state.pageSize],
  );
  const results = useSchoolResults(resultsParams, view === 'results');
  const qualified = useQualifiedStudents(qualifiedParams, view === 'qualified');

  const paging = {
    page: state.page,
    pageSize: state.pageSize,
    onPageChange: (page: number) => {
      go({ page });
    },
    onPageSizeChange: (pageSize: number) => {
      go({ pageSize, page: 1 });
    },
    filtered,
    onResetFilters: () => {
      applyFilters(NO_FILTERS);
    },
  };

  return (
    <>
      <ResultsFilterBar options={options} filters={filters} onApply={applyFilters} />
      <Tabs
        aria-label="Results and reports sections"
        value={view}
        onChange={(next) => {
          go({ view: next as ResultsView, page: 1 });
        }}
        items={[
          {
            value: 'results',
            label: 'Examination results',
            icon: <ClipboardList />,
            content: (
              <section>
                <SectionHeader
                  title="Examination results"
                  note="One row per student and exam: the latest published result. Uses every filter."
                  actions={
                    <ExportButtons
                      reportType="RESULTS"
                      filters={filters}
                      sort={state.sort}
                      onQueued={showExports}
                    />
                  }
                />
                <ResultsTable
                  mode="results"
                  caption="Examination results"
                  query={results}
                  sort={state.sort}
                  onSortChange={(sort) => {
                    go({ sort: sort ?? DEFAULT_SORT, page: 1 });
                  }}
                  emptyTitle="No results yet"
                  emptyDescription="Results of your students appear here once they are computed."
                  {...paging}
                />
              </section>
            ),
          },
          {
            value: 'sections',
            label: 'Section-wise performance',
            icon: <BarChart3 />,
            content: (
              <section>
                <SectionHeader
                  title="Section-wise performance"
                  note="Your school against all schools, for one exam. Uses the exam and grade filters."
                  actions={
                    <ExportButtons
                      reportType="SECTION_PERFORMANCE"
                      filters={filters}
                      disabledReason={filters.examId ? null : 'Choose an exam first'}
                      onQueued={showExports}
                    />
                  }
                />
                <SectionPerformanceView
                  options={options}
                  filters={filters}
                  onSelectExam={(examId) => {
                    const exam = options.exams.find((item) => item.id === examId);
                    applyFilters({
                      ...filters,
                      examId,
                      // Keep the level filter consistent with the chosen exam.
                      examLevelId: exam ? exam.examLevelId : filters.examLevelId,
                    });
                  }}
                />
              </section>
            ),
          },
          {
            value: 'qualified',
            label: 'Qualified students',
            icon: <Award />,
            content: (
              <section>
                <SectionHeader
                  title="Qualified students"
                  note="Students who passed a level that has a next level. Qualified only, unless a qualification status is chosen; the result status filter does not apply."
                  actions={
                    <ExportButtons
                      reportType="QUALIFIED_STUDENTS"
                      filters={filters}
                      onQueued={showExports}
                    />
                  }
                />
                <ResultsTable
                  mode="qualified"
                  caption="Qualified students"
                  query={qualified}
                  emptyTitle="No qualified students yet"
                  emptyDescription="Students who pass a level appear here once results are published."
                  {...paging}
                />
              </section>
            ),
          },
          {
            value: 'exports',
            label: 'Export reports',
            icon: <FileDown />,
            content: (
              <section>
                <SectionHeader
                  title="Export reports"
                  note="Excel and PDF files are generated in the background; this list updates by itself."
                />
                <ExportsView options={options} filters={filters} sort={state.sort} />
              </section>
            ),
          },
        ]}
      />
    </>
  );
}

/**
 * School Results and Reports for School Admins: the school's examination results, section
 * averages against all schools, students qualified for the next level, and XLSX/PDF exports.
 * The school is the signed-in admin's, decided by the backend from the session; the page never
 * sends a school id. Filters, the open section and the page live in the URL.
 */
export function SchoolResultsPage() {
  const options = useSchoolResultsOptions();
  const error = options.isError ? normalizeApiError(options.error) : null;

  return (
    <div className={styles.page}>
      <PageHeader
        title="Results and reports"
        description={
          options.data
            ? `${options.data.school.name}${options.data.school.code ? ` · ${options.data.school.code}` : ''}`
            : 'Examination results of your school.'
        }
      />
      {options.isPending && (
        <div aria-busy="true" className={styles.stackLarge}>
          <Skeleton height="var(--space-24)" />
          <Skeleton height="var(--space-24)" />
        </div>
      )}
      {error && (
        <ErrorState
          title="Results could not be loaded"
          message={
            error.kind === 'forbidden'
              ? 'You do not have permission to view your school’s results.'
              : 'Try again in a moment.'
          }
          onRetry={() => void options.refetch()}
          retrying={options.isFetching}
        />
      )}
      {options.data && <Report options={options.data} />}
    </div>
  );
}
