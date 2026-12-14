import { useMemo, useState } from 'react';
import { ClipboardList, Lock, Search, Settings, Upload } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { StatCard } from '@/components/common/StatCard';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useFinalizeResults, useResultConfig, useResultList } from '@/hooks/use-level3-results';
import { type ResultQuery, type ResultRow, type ResultStatus } from '@/types/level3-results';

import { LEVEL_3_RESULTS_CORRECT, LEVEL_3_RESULTS_MANAGE } from '../access';
import {
  describeResultsFailure,
  formatPercent,
  formatScore,
  PAGE_SIZE_OPTIONS,
  RANKING_STATUS_TEXT,
  RESULT_OPTIONS,
  RESULT_TEXT,
  type ResultsFailure,
} from '../level3-results-model';
import { ConfirmDialog } from './ConfirmDialog';
import { Feedback } from './Feedback';
import { ImportDialog } from './ImportDialog';
import { ResultConfigDialog } from './ResultConfigDialog';
import { ResultEntryDialog } from './ResultEntryDialog';
import { type Scope, ScopeFilter } from './ScopeFilter';

import styles from '../Level3Results.module.css';

type Dialog =
  | { kind: 'config' }
  | { kind: 'import' }
  | { kind: 'finalize' }
  | { kind: 'entry'; row: ResultRow; mode: 'enter' | 'correct' };

/**
 * Offline results: settings, one-by-one entry, bulk Excel upload, corrections and finalizing.
 * Finalized results are read-only; a correction needs its own permission and a reason.
 */
export function ResultsTab({ examId }: { examId: string }) {
  const can = useAccess();
  const manage = can(LEVEL_3_RESULTS_MANAGE);
  const correct = can(LEVEL_3_RESULTS_CORRECT);
  const config = useResultConfig(examId);
  const finalize = useFinalizeResults(examId);
  const [scope, setScope] = useState<Scope>({ venueId: null, slotId: null });
  const [filters, setFilters] = useState<{
    resultStatus: ResultStatus | null;
    page: number;
    pageSize: number;
  }>({ resultStatus: null, page: 1, pageSize: PAGE_SIZE_OPTIONS[0] });
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText).trim();
  const query = useMemo<ResultQuery>(
    () => ({ examId, ...scope, search, ...filters }),
    [examId, scope, search, filters],
  );
  const list = useResultList(query);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [failure, setFailure] = useState<ResultsFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const summary = list.data?.summary;
  const allFinalized =
    summary !== undefined && summary.eligible > 0 && summary.finalized >= summary.eligible;
  const published = summary !== undefined && summary.published > 0;

  const columns: DataTableColumn<ResultRow>[] = [
    { id: 'roll', header: 'Roll number', hideable: false, cell: (row) => row.rollNumber },
    {
      id: 'student',
      header: 'Student',
      cell: (row) => (
        <span className={styles.stack}>
          <span className={styles.name}>{row.studentName}</span>
          <span className={styles.muted}>{row.schoolName ?? ''}</span>
        </span>
      ),
    },
    { id: 'attendance', header: 'Attendance', cell: (row) => row.attendanceStatus.toLowerCase() },
    { id: 'score', header: 'Score', cell: (row) => formatScore(row.score) },
    { id: 'max', header: 'Maximum', cell: (row) => formatScore(row.maximumMarks) },
    { id: 'percentage', header: 'Percentage', cell: (row) => formatPercent(row.percentage) },
    {
      id: 'status',
      header: 'Result',
      cell: (row) => (
        <Badge tone={RESULT_TEXT[row.resultStatus].tone} dot>
          {RESULT_TEXT[row.resultStatus].label}
        </Badge>
      ),
    },
  ];

  const rowActions = (row: ResultRow) => {
    if (!manage) return [];
    if (row.resultStatus === 'PENDING' || row.resultStatus === 'DRAFT') {
      return row.attendanceStatus === 'PRESENT'
        ? [
            {
              id: 'enter',
              label: row.resultStatus === 'DRAFT' ? 'Edit result' : 'Enter result',
              onSelect: () => {
                setDialog({ kind: 'entry', row, mode: 'enter' });
              },
            },
          ]
        : [];
    }
    if (row.resultStatus === 'FINALIZED' && correct && row.resultId) {
      return [
        {
          id: 'correct',
          label: 'Correct result',
          onSelect: () => {
            setDialog({ kind: 'entry', row, mode: 'correct' });
          },
        },
      ];
    }
    return [];
  };

  return (
    <div className={styles.section}>
      <Feedback failure={failure} notice={notice} />
      <div className={styles.grid}>
        <StatCard label="Present students" value={summary?.eligible ?? '—'} />
        <StatCard label="Results entered" value={summary?.entered ?? '—'} />
        <StatCard label="Waiting for a result" value={summary?.pending ?? '—'} tone="warning" />
        <StatCard label="Finalized" value={summary?.finalized ?? '—'} tone="success" />
        <StatCard
          label="Rankings"
          value={summary ? RANKING_STATUS_TEXT[summary.rankingStatus].label : '—'}
        />
      </div>
      <div className={styles.actions}>
        <Button
          variant="secondary"
          leadingIcon={<Settings aria-hidden="true" />}
          disabled={!config.data}
          onClick={() => {
            setDialog({ kind: 'config' });
          }}
        >
          Result settings
        </Button>
        {manage && (
          <>
            <Button
              variant="secondary"
              leadingIcon={<Upload aria-hidden="true" />}
              disabled={allFinalized || published}
              onClick={() => {
                setDialog({ kind: 'import' });
              }}
            >
              Bulk upload
            </Button>
            <Button
              leadingIcon={<Lock aria-hidden="true" />}
              disabled={allFinalized || published}
              onClick={() => {
                setDialog({ kind: 'finalize' });
              }}
            >
              Finalize results
            </Button>
          </>
        )}
      </div>
      <DataTable
        caption="Level 3 results"
        hideCaption
        columns={columns}
        rows={[...(list.data?.items ?? [])]}
        getRowId={(row) => row.studentId}
        getRowLabel={(row) => row.studentName}
        loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
        error={list.isError ? describeResultsFailure(list.error, 'load').message : false}
        onRetry={() => void list.refetch()}
        showColumnToggle={false}
        rowActions={rowActions}
        toolbar={
          <div className={styles.toolbar}>
            <TextInput
              label="Search"
              type="search"
              placeholder="Roll number or name"
              prefix={<Search aria-hidden="true" />}
              maxLength={100}
              value={searchText}
              onChange={(event) => {
                setSearchText(event.target.value);
                setFilters((current) => ({ ...current, page: 1 }));
              }}
            />
            <ScopeFilter
              examId={examId}
              scope={scope}
              onChange={(next) => {
                setScope(next);
                setFilters((current) => ({ ...current, page: 1 }));
              }}
            />
            <Select
              label="Result"
              options={RESULT_OPTIONS}
              value={filters.resultStatus}
              placeholder="All"
              clearable
              onChange={(value) => {
                setFilters((current) => ({
                  ...current,
                  page: 1,
                  resultStatus: value as ResultStatus | null,
                }));
              }}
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
                onPageSizeChange: (next) => {
                  setFilters((current) => ({ ...current, page: 1, pageSize: next }));
                },
              }
            : undefined
        }
        emptyState={
          <EmptyState
            icon={ClipboardList}
            title="No results to show"
            description="Students marked present appear here for result entry."
          />
        }
      />
      {dialog?.kind === 'config' && config.data && (
        <ResultConfigDialog
          examId={examId}
          config={config.data}
          readOnly={!manage}
          onSaved={() => {
            setFailure(null);
            setNotice('Result settings saved.');
          }}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'import' && (
        <ImportDialog
          examId={examId}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'entry' && (
        <ResultEntryDialog
          examId={examId}
          row={dialog.row}
          mode={dialog.mode}
          onSaved={(message) => {
            setFailure(null);
            setNotice(message);
          }}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'finalize' && (
        <ConfirmDialog
          title="Finalize results"
          description="Every student who was present needs a result. Finalized results become read-only and can then be ranked and published."
          confirmLabel="Finalize results"
          action="finalize"
          run={() =>
            finalize.mutateAsync(undefined).then((result) => {
              setFailure(null);
              setNotice(
                result.unchanged
                  ? 'The results were already finalized.'
                  : 'Results finalized. You can now calculate the rankings.',
              );
            })
          }
          onDone={() => undefined}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}
