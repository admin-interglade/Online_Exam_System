import { type ReactNode, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { Columns3, FileDown, Grid3x3, Trophy } from 'lucide-react';

import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { usePerformanceOptions } from '@/hooks/use-school-performance-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type PerformanceFilters, type PerformanceOptions } from '@/types/school-performance';

import { ComparisonView } from './components/ComparisonView';
import { ExportPanel } from './components/ExportPanel';
import { PerformanceFilterBar } from './components/PerformanceFilterBar';
import { RankingTable } from './components/RankingTable';
import { SectionHeatmap } from './components/SectionHeatmap';
import {
  type PerformanceState,
  type PerformanceView,
  readState,
  writeState,
} from './performance-model';

import styles from './SchoolPerformance.module.css';

function SectionHeader({ title, note }: { title: string; note: ReactNode }) {
  return (
    <div className={styles.sectionHeader}>
      <div className={styles.stack}>
        <h2 className={styles.sectionTitle}>{title}</h2>
        <p className={styles.muted}>{note}</p>
      </div>
    </div>
  );
}

function Report({ options }: { options: PerformanceOptions }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const state = useMemo(() => readState(searchParams), [searchParams]);

  const go = (next: Partial<PerformanceState>) => {
    setSearchParams(writeState({ ...state, ...next }), { replace: true });
  };
  const applyFilters = (filters: PerformanceFilters) => {
    go({ filters, page: 1 });
  };

  return (
    <>
      <PerformanceFilterBar options={options} filters={state.filters} onApply={applyFilters} />
      <Tabs
        aria-label="School performance views"
        value={state.view}
        onChange={(view) => {
          go({ view: view as PerformanceView, page: 1 });
        }}
        items={[
          {
            value: 'rankings',
            label: 'Rankings',
            icon: <Trophy />,
            content: (
              <section>
                <SectionHeader
                  title="School rankings"
                  note="Higher is better. Equal values share a rank. Open a school for its full report."
                />
                <RankingTable
                  options={options}
                  state={state}
                  onMetricChange={(metric) => {
                    go({ metric, page: 1 });
                  }}
                  onPageChange={(page) => {
                    go({ page });
                  }}
                  onPageSizeChange={(pageSize) => {
                    go({ pageSize, page: 1 });
                  }}
                />
              </section>
            ),
          },
          {
            value: 'heatmap',
            label: 'Section heatmap',
            icon: <Grid3x3 />,
            content: (
              <section>
                <SectionHeader
                  title="Section-wise performance"
                  note="One exam at a time: every school’s average per section."
                />
                <SectionHeatmap
                  options={options}
                  filters={state.filters}
                  onSelectExam={(examId) => {
                    const exam = options.exams.find((item) => item.id === examId);
                    applyFilters({
                      ...state.filters,
                      examId,
                      // Keep the level and category filters consistent with the chosen exam.
                      examLevelId: exam ? exam.examLevelId : state.filters.examLevelId,
                      categoryId: exam ? exam.categoryId : state.filters.categoryId,
                    });
                  }}
                />
              </section>
            ),
          },
          {
            value: 'compare',
            label: 'Compare schools',
            icon: <Columns3 />,
            content: (
              <section>
                <SectionHeader
                  title="Compare schools"
                  note="Every metric side by side, with each school’s rank among all schools."
                />
                <ComparisonView
                  options={options}
                  filters={state.filters}
                  schoolIds={state.schoolIds}
                  onSchoolsChange={(schoolIds) => {
                    go({ schoolIds });
                  }}
                />
              </section>
            ),
          },
          {
            value: 'exports',
            label: 'Exports',
            icon: <FileDown />,
            content: (
              <section>
                <SectionHeader
                  title="Exports"
                  note="Excel and CSV files are generated in the background; this list updates by itself."
                />
                <ExportPanel options={options} state={state} />
              </section>
            ),
          },
        ]}
      />
    </>
  );
}

/**
 * School Performance Comparison for Organization Admins: schools ranked by four metrics, a
 * section heatmap for one exam, side-by-side comparison, exports, and (from a school's detail)
 * sharing with its School Admins. The organization is decided by the backend from the session.
 * Filters, view, metric, page and compared schools live in the URL.
 */
export function SchoolPerformancePage() {
  const options = usePerformanceOptions();
  const error = options.isError ? normalizeApiError(options.error) : null;

  return (
    <div className={styles.page}>
      <PageHeader
        title="School performance"
        description="Compare schools across your organization by results, qualifiers and participation."
      />
      {options.isPending && (
        <div aria-busy="true" className={styles.stackLarge}>
          <Skeleton height="var(--space-24)" />
          <Skeleton height="var(--space-24)" />
        </div>
      )}
      {error && (
        <ErrorState
          title="School performance could not be loaded"
          message={
            error.kind === 'forbidden'
              ? 'You do not have permission to compare schools.'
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
