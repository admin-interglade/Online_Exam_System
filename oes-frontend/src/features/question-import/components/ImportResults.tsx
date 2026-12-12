import { useState } from 'react';
import { FileDown, Rows3 } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { questionImportService } from '@/services/question-import/question-import-service';
import { type ImportResult, type ImportRow } from '@/types/question-import';
import { saveBlob } from '@/utils/download';

import {
  ACTION_LABELS,
  ACTION_TONES,
  downloadFailure,
  DUPLICATE_LABELS,
  DUPLICATE_TONES,
  matchesFilter,
  outcomeMessage,
  ROW_FILTER_LABELS,
  type RowFilter,
} from '../import-model';

import styles from '../QuestionImport.module.css';

const FILTERS = Object.keys(ROW_FILTER_LABELS) as RowFilter[];
const PAGE_SIZES = [25, 50, 100] as const;

const shown = (value: number | null) =>
  value === null ? 'Not reported' : value.toLocaleString('en-IN');

function Metric({ label, value }: { label: string; value: number | null }) {
  return (
    <div className={styles.metric}>
      <dt>{label}</dt>
      <dd>{shown(value)}</dd>
    </div>
  );
}

function RowDetails({ row }: { row: ImportRow }) {
  if (row.issues.length === 0 && !row.duplicateReason) return '—';
  return (
    <ul className={styles.issues}>
      {row.issues.map((issue, index) => (
        <li key={`${issue.field ?? 'row'}-${String(index)}`}>
          {issue.field && <strong>{issue.field}: </strong>}
          {issue.message}
        </li>
      ))}
      {row.duplicateReason && <li>Duplicate: {row.duplicateReason}</li>}
    </ul>
  );
}

export interface ImportResultsProps {
  result: ImportResult;
  /** The file these results belong to. */
  fileName: string;
  /** The error-report download is agreed and switched on. */
  errorReport: boolean;
}

/**
 * What the backend returned for a validation or an import: its outcome, its counts and every
 * row. Nothing here is counted or classified in the browser.
 */
export function ImportResults({ result, fileName, errorReport }: ImportResultsProps) {
  const [filter, setFilter] = useState<RowFilter | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportFailure, setReportFailure] = useState<string | null>(null);

  const imported = result.stage === 'IMPORT';
  const { summary } = result;
  const headline = outcomeMessage(result.stage, result.outcome);
  const rows = result.rows.filter((row) => matchesFilter(row, filter));
  const visible = rows.slice((page - 1) * pageSize, page * pageSize);
  const hasInvalidRows = result.rows.some((row) => matchesFilter(row, 'INVALID'));
  const importId = result.importId;
  const reportOffered = errorReport && imported && result.errorReportAvailable && importId !== null;

  const downloadReport = async (id: string) => {
    setReportBusy(true);
    setReportFailure(null);
    try {
      const report = await questionImportService.downloadErrorReport(id);
      // The report's format is the backend's choice; name the file after what was sent.
      const extension = report.type.includes('csv') ? 'csv' : 'xlsx';
      saveBlob(report, `question-import-errors-${id}.${extension}`);
    } catch (error: unknown) {
      setReportFailure(downloadFailure(error));
    } finally {
      setReportBusy(false);
    }
  };

  const columns: DataTableColumn<ImportRow>[] = [
    { id: 'row', header: 'Row', align: 'end', hideable: false, cell: (row) => row.rowNumber },
    {
      id: 'question',
      header: 'Question',
      hideable: false,
      cell: (row) => <span className={styles.question}>{row.questionText ?? '—'}</span>,
    },
    { id: 'category', header: 'Category', cell: (row) => row.category ?? '—' },
    { id: 'complexity', header: 'Complexity', cell: (row) => row.complexity ?? '—' },
    { id: 'answerType', header: 'Answer type', cell: (row) => row.answerType ?? '—' },
    {
      id: 'validation',
      header: 'Validation',
      cell: (row) => (
        <Badge tone={row.validation === 'VALID' ? 'success' : 'error'}>
          {row.validation === 'VALID' ? 'Valid' : 'Invalid'}
        </Badge>
      ),
    },
    {
      id: 'duplicate',
      header: 'Duplicate',
      cell: (row) => (
        <Badge tone={DUPLICATE_TONES[row.duplicate]}>{DUPLICATE_LABELS[row.duplicate]}</Badge>
      ),
    },
    ...(imported
      ? [
          {
            id: 'result',
            header: 'Result',
            cell: (row: ImportRow) => (
              <div className={styles.stack}>
                {row.action ? (
                  <Badge tone={ACTION_TONES[row.action]}>{ACTION_LABELS[row.action]}</Badge>
                ) : (
                  '—'
                )}
                {row.reviewStatus && (
                  <span className={styles.muted}>Review status: {row.reviewStatus}</span>
                )}
              </div>
            ),
          },
        ]
      : []),
    { id: 'details', header: 'Details', cell: (row) => <RowDetails row={row} /> },
  ];

  return (
    <Card
      as="section"
      aria-label={imported ? 'Import results' : 'Validation results'}
      title={imported ? 'Import results' : 'Validation results'}
      description={`File: ${fileName}`}
    >
      <div className={styles.sections}>
        <Alert status={headline.status} title={headline.title}>
          {headline.message}
        </Alert>
        {result.replayed && (
          <Alert status="info" title="This file was already imported">
            The same file was imported successfully in the last 24 hours, so nothing was imported
            again. These are the results of that earlier import.
          </Alert>
        )}

        <dl className={styles.metrics} aria-label="Summary">
          <Metric label="Total rows processed" value={summary.totalRows} />
          {imported && <Metric label="Successfully imported" value={summary.importedCount} />}
          <Metric label="Failed rows" value={summary.failedCount} />
          <Metric label="Exact duplicates" value={summary.exactDuplicateCount} />
          {summary.similarDuplicateCount !== null && (
            <Metric label="Potentially similar" value={summary.similarDuplicateCount} />
          )}
          {summary.pendingReviewCount !== null && (
            <Metric label="Awaiting review" value={summary.pendingReviewCount} />
          )}
        </dl>

        <div className={styles.inline}>
          {hasInvalidRows && (
            <Button
              variant="secondary"
              onClick={() => {
                setFilter('INVALID');
                setPage(1);
              }}
            >
              View validation errors
            </Button>
          )}
          {reportOffered && (
            <Button
              variant="secondary"
              leadingIcon={<FileDown aria-hidden="true" />}
              loading={reportBusy}
              onClick={() => void downloadReport(importId)}
            >
              Download error report
            </Button>
          )}
        </div>
        {reportFailure && (
          <Alert status="error" title="The error report was not downloaded">
            {reportFailure} You can try again.
          </Alert>
        )}

        <DataTable
          caption="Rows of the file"
          columns={columns}
          rows={visible}
          getRowId={(row) => String(row.rowNumber)}
          getRowLabel={(row) => `Row ${String(row.rowNumber)}`}
          pagination={{
            page,
            pageSize,
            totalItems: rows.length,
            pageSizeOptions: PAGE_SIZES,
            onPageChange: setPage,
            onPageSizeChange: (next) => {
              setPageSize(next);
              setPage(1);
            },
          }}
          toolbar={
            <div className={styles.inline}>
              <Select
                label="Show rows"
                options={FILTERS.map((value) => ({ value, label: ROW_FILTER_LABELS[value] }))}
                value={filter}
                placeholder="All rows"
                clearable
                onChange={(value) => {
                  setFilter(value as RowFilter | null);
                  setPage(1);
                }}
              />
            </div>
          }
          emptyState={
            <EmptyState
              icon={Rows3}
              title={filter ? 'No rows in this group' : 'No rows were returned'}
              description={filter ? 'Choose another group to see other rows.' : undefined}
            />
          }
        />
      </div>
    </Card>
  );
}
