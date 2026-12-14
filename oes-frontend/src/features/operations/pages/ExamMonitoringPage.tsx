import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { StatCard } from '@/components/common/StatCard';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Select } from '@/components/inputs/Select';
import { DataTable, type DataTableColumn } from '@/components/tables';
import {
  EXAM_DASHBOARD_REFRESH_MS,
  useExamDashboard,
  useExamWindows,
} from '@/hooks/use-operations';
import { type DashboardRange, type QueueRow, type WorkerRow } from '@/types/operations';

import { LinkList } from '../components/LinkList';
import { OperationsNav } from '../components/OperationsNav';
import {
  checkTone,
  DASHBOARD_RANGE_OPTIONS,
  describeOpsFailure,
  ENVIRONMENT_OPTIONS,
  formatAge,
  formatInstant,
  formatMs,
  formatNumber,
  formatPercent,
  queueTone,
  rateTone,
  safeLinks,
  secondsSince,
  windowLabel,
} from '../operations-model';

import styles from '../Operations.module.css';

/**
 * The live view during an exam: sessions, throughput, failures, API latency, queues, backlogs,
 * database, Redis, process and workers. It re-reads every 10 seconds. Every number is an
 * aggregate computed by the server; nothing here identifies a student.
 */
export function ExamMonitoringPage() {
  const [examId, setExamId] = useState<string | null>(null);
  const [range, setRange] = useState<DashboardRange>('15m');
  const [environment, setEnvironment] = useState<string | null>('production');
  const windows = useExamWindows();
  const examWindows = windows.data?.items;
  const selected = examWindows?.find((entry) => entry.examId === examId) ?? null;
  const [cycleId, setCycleId] = useState<string | null>(null);
  const cycles = useMemo(
    () =>
      [
        ...new Set(
          (examWindows ?? [])
            .map((entry) => entry.examCycleId)
            .filter((value): value is string => value !== null),
        ),
      ].map((value) => ({ value, label: value })),
    [examWindows],
  );

  const dashboard = useExamDashboard({
    examId,
    examCycleId: cycleId,
    range,
    environment,
  });
  const data = dashboard.data;
  const state = data ? windowLabel(data) : null;
  const age = data ? secondsSince(data.asOf) : null;

  const queueColumns: DataTableColumn<QueueRow>[] = [
    { id: 'name', header: 'Queue', hideable: false, cell: (row) => row.name },
    { id: 'depth', header: 'Depth', align: 'end', cell: (row) => formatNumber(row.depth) },
    {
      id: 'age',
      header: 'Oldest message',
      align: 'end',
      cell: (row) => formatAge(row.oldestAgeSeconds),
    },
    {
      id: 'dlq',
      header: 'Dead letters',
      align: 'end',
      cell: (row) => (
        <Badge tone={row.dlq > 0 ? 'error' : 'success'}>{formatNumber(row.dlq)}</Badge>
      ),
    },
    {
      id: 'consumers',
      header: 'Consumers',
      align: 'end',
      cell: (row) => formatNumber(row.consumers),
    },
    {
      id: 'state',
      header: 'State',
      cell: (row) => {
        const tone = queueTone(row.depth, row.dlq);
        return (
          <Badge tone={tone === 'neutral' ? 'neutral' : tone}>
            {tone === 'success' ? 'Healthy' : tone === 'warning' ? 'Backlog' : 'Needs attention'}
          </Badge>
        );
      },
    },
  ];

  const workerColumns: DataTableColumn<WorkerRow>[] = [
    { id: 'name', header: 'Worker', hideable: false, cell: (row) => row.name },
    {
      id: 'status',
      header: 'Health',
      cell: (row) => {
        const tone = checkTone(row.status);
        return (
          <Badge tone={tone} dot>
            {row.status}
          </Badge>
        );
      },
    },
    { id: 'active', header: 'Active jobs', align: 'end', cell: (row) => formatNumber(row.active) },
    { id: 'last', header: 'Last run', cell: (row) => formatInstant(row.lastRunAt) },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Exam monitoring"
        description="Live view of exam health. Refreshes every 10 seconds."
      />
      <OperationsNav />
      <div className={styles.toolbar}>
        <Select
          label="Exam"
          placeholder="All exams"
          clearable
          options={(examWindows ?? []).map((entry) => ({
            value: entry.examId,
            label: entry.examName,
          }))}
          value={examId}
          onChange={(value) => {
            setExamId(value);
            setCycleId(null);
          }}
        />
        <Select
          label="Exam cycle"
          placeholder="All cycles"
          clearable
          options={cycles}
          value={cycleId ?? selected?.examCycleId ?? null}
          onChange={setCycleId}
        />
        <Select
          label="Time range"
          options={DASHBOARD_RANGE_OPTIONS}
          value={range}
          onChange={(value) => {
            if (value) setRange(value as DashboardRange);
          }}
        />
        <Select
          label="Environment"
          placeholder="All environments"
          clearable
          options={ENVIRONMENT_OPTIONS}
          value={environment}
          onChange={setEnvironment}
        />
      </div>
      {dashboard.isError && !data && (
        <ErrorState
          title="Could not load the exam dashboard"
          message={describeOpsFailure(dashboard.error, 'load').message}
          onRetry={() => void dashboard.refetch()}
        />
      )}
      {dashboard.isPending && <p className={styles.muted}>Loading the dashboard…</p>}
      {data && state && (
        <>
          <div className={styles.banner} role="status" aria-label="Monitoring mode">
            <Badge tone={state.tone} dot>
              {state.label}
            </Badge>
            <span className={styles.muted}>
              <RefreshCw aria-hidden="true" size={14} /> Updated{' '}
              {age === null ? '—' : `${String(age)} s ago`} (every{' '}
              {String(EXAM_DASHBOARD_REFRESH_MS / 1000)} s)
              {dashboard.isError ? ' · the last refresh failed' : ''}
            </span>
          </div>
          <section aria-label="Sessions" className={styles.section}>
            <h2>Sessions and activity</h2>
            <div className={styles.grid}>
              <StatCard
                label="Active students"
                value={formatNumber(data.sessions.activeStudents)}
              />
              <StatCard
                label="Active exam attempts"
                value={formatNumber(data.sessions.activeAttempts)}
              />
              {Object.entries(data.sessions.byLevel).map(([level, total]) => (
                <StatCard
                  key={level}
                  label={level.replaceAll('_', ' ')}
                  value={formatNumber(total)}
                />
              ))}
              <StatCard
                label="Exam starts / min"
                value={formatNumber(data.rates.startsPerMinute, 1)}
              />
              <StatCard
                label="Answers saved / min"
                value={formatNumber(data.rates.answersSavedPerMinute, 1)}
              />
              <StatCard
                label="Submissions / min"
                value={formatNumber(data.rates.submissionsPerMinute, 1)}
              />
            </div>
          </section>
          <section aria-label="Failures" className={styles.section}>
            <h2>Failures and API</h2>
            <div className={styles.grid}>
              <StatCard
                label="Answer-save failure rate"
                value={formatPercent(data.failures.answerSaveFailureRate)}
                tone={rateTone(data.failures.answerSaveFailureRate)}
              />
              <StatCard
                label="Submission failure rate"
                value={formatPercent(data.failures.submissionFailureRate)}
                tone={rateTone(data.failures.submissionFailureRate)}
              />
              <StatCard
                label="Answer sync failures"
                value={formatNumber(data.failures.answerSyncFailures)}
              />
              <StatCard label="API p95 latency" value={formatMs(data.api.p95Ms)} />
              <StatCard label="API p99 latency" value={formatMs(data.api.p99Ms)} />
              <StatCard
                label="HTTP 5xx rate"
                value={formatPercent(data.api.http5xxRate)}
                tone={rateTone(data.api.http5xxRate)}
              />
              <StatCard label="Requests / s" value={formatNumber(data.api.requestRate, 1)} />
            </div>
          </section>
          <section aria-label="Backlogs and platform" className={styles.section}>
            <h2>Backlogs and platform</h2>
            <div className={styles.grid}>
              <StatCard label="Evaluation backlog" value={formatNumber(data.evaluationBacklog)} />
              <StatCard label="Proctor backlog" value={formatNumber(data.proctorBacklog)} />
              <StatCard
                label="Database"
                value={
                  data.database.available === null
                    ? '—'
                    : data.database.available
                      ? 'Available'
                      : 'Unavailable'
                }
                tone={data.database.available === false ? 'error' : 'success'}
                hint={`Connections: ${formatNumber(data.database.poolActive)} active, ${formatNumber(data.database.poolIdle)} idle, ${formatNumber(data.database.poolWaiting)} waiting`}
              />
              <StatCard
                label="Redis"
                value={data.redis.status ?? '—'}
                tone={checkTone(data.redis.status)}
                hint={`Hit rate ${formatPercent(data.redis.hitRate)}`}
              />
              <StatCard label="CPU (this service)" value={formatPercent(data.process.cpuPercent)} />
              <StatCard
                label="Memory (this service)"
                value={formatPercent(data.process.memoryPercent)}
              />
            </div>
          </section>
          <DataTable
            caption="Queues"
            columns={queueColumns}
            rows={data.queues}
            getRowId={(row) => row.name}
            getRowLabel={(row) => row.name}
            showColumnToggle={false}
          />
          <DataTable
            caption="Workers"
            columns={workerColumns}
            rows={data.workers}
            getRowId={(row) => row.name}
            getRowLabel={(row) => row.name}
            showColumnToggle={false}
          />
          <p className={styles.muted}>
            Host CPU, disk and network are in the infrastructure dashboard of the monitoring
            platform.
          </p>
          {safeLinks({ dashboardUrl: data.grafanaUrl }).length > 0 && (
            <LinkList
              links={safeLinks({ dashboardUrl: data.grafanaUrl }).map((link) => ({
                ...link,
                label: 'Infrastructure dashboard',
              }))}
            />
          )}
        </>
      )}
    </div>
  );
}
