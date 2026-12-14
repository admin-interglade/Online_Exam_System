import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { BellRing } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { StatCard } from '@/components/common/StatCard';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useAlerts, useAlertSummary } from '@/hooks/use-operations';
import { type AlertQuery, type AlertRange, type OpsAlert, SEVERITIES } from '@/types/operations';

import { OPERATIONS_PATHS } from '../access';
import { Feedback } from '../components/Feedback';
import { OperationsNav } from '../components/OperationsNav';
import {
  ALERT_RANGE_OPTIONS,
  describeOpsFailure,
  ENVIRONMENT_OPTIONS,
  formatInstant,
  PAGE_SIZE_OPTIONS,
  SEVERITY_OPTIONS,
  SEVERITY_TEXT,
  STATUS_OPTIONS,
  STATUS_TEXT,
} from '../operations-model';

import styles from '../Operations.module.css';

/**
 * The alert dashboard: what is firing now, by severity, status and service, and the recent
 * history. It shows what the server holds; acknowledging happens on the alert's own page.
 */
export function AlertsPage() {
  const [environment, setEnvironment] = useState<string | null>('production');
  const [range, setRange] = useState<AlertRange>('24h');
  const [severity, setSeverity] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [serviceText, setServiceText] = useState('');
  const service = useDebouncedValue(serviceText).trim();
  const [paging, setPaging] = useState<{ page: number; pageSize: number }>({
    page: 1,
    pageSize: PAGE_SIZE_OPTIONS[0],
  });
  const resetPage = () => {
    setPaging((current) => ({ ...current, page: 1 }));
  };

  const summary = useAlertSummary(environment, range);
  const query = useMemo<AlertQuery>(
    () => ({
      status,
      severity,
      service: service === '' ? null : service,
      environment,
      range,
      ...paging,
    }),
    [status, severity, service, environment, range, paging],
  );
  const list = useAlerts(query);
  const counts = summary.data;

  const columns: DataTableColumn<OpsAlert>[] = [
    {
      id: 'severity',
      header: 'Severity',
      hideable: false,
      cell: (row) => (
        <Badge tone={SEVERITY_TEXT[row.severity].tone} dot>
          {SEVERITY_TEXT[row.severity].label}
        </Badge>
      ),
    },
    {
      id: 'alert',
      header: 'Alert',
      hideable: false,
      cell: (row) => (
        <span className={styles.stack}>
          <Link className={styles.name} to={OPERATIONS_PATHS.alert(row.id)}>
            {row.summary}
          </Link>
          <span className={styles.muted}>
            {row.alertName}
            {row.route ? ` · ${row.route}` : ''}
          </span>
        </span>
      ),
    },
    { id: 'service', header: 'Service', cell: (row) => row.service ?? '—' },
    { id: 'environment', header: 'Environment', cell: (row) => row.environment ?? '—' },
    {
      id: 'status',
      header: 'Status',
      cell: (row) => (
        <Badge tone={STATUS_TEXT[row.status].tone}>{STATUS_TEXT[row.status].label}</Badge>
      ),
    },
    { id: 'detected', header: 'Detected', cell: (row) => formatInstant(row.detectedAt) },
    { id: 'count', header: 'Times', align: 'end', cell: (row) => row.occurrenceCount },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Operations"
        description="Alerts, incidents and exam-day monitoring for the production system."
      />
      <OperationsNav />
      <div className={styles.toolbar}>
        <Select
          label="Environment"
          placeholder="All environments"
          clearable
          options={ENVIRONMENT_OPTIONS}
          value={environment}
          onChange={(value) => {
            setEnvironment(value);
            resetPage();
          }}
        />
        <Select
          label="Time range"
          options={ALERT_RANGE_OPTIONS}
          value={range}
          onChange={(value) => {
            if (value) setRange(value as AlertRange);
            resetPage();
          }}
        />
        <Select
          label="Severity"
          placeholder="All severities"
          clearable
          options={SEVERITY_OPTIONS}
          value={severity}
          onChange={(value) => {
            setSeverity(value);
            resetPage();
          }}
        />
        <Select
          label="Status"
          placeholder="All statuses"
          clearable
          options={STATUS_OPTIONS}
          value={status}
          onChange={(value) => {
            setStatus(value);
            resetPage();
          }}
        />
        <TextInput
          label="Service"
          placeholder="exam-api"
          maxLength={100}
          value={serviceText}
          onChange={(event) => {
            setServiceText(event.target.value);
            resetPage();
          }}
        />
      </div>
      {summary.isError && (
        <Feedback failure={describeOpsFailure(summary.error, 'load')} notice={null} />
      )}
      <div className={styles.grid}>
        <StatCard
          label="Active alerts"
          value={counts?.active ?? '—'}
          tone={counts && counts.active > 0 ? 'warning' : 'success'}
        />
        {SEVERITIES.map((level) => (
          <StatCard
            key={level}
            label={SEVERITY_TEXT[level].label}
            value={counts?.bySeverity[level] ?? '—'}
            tone={counts && counts.bySeverity[level] > 0 ? SEVERITY_TEXT[level].tone : 'neutral'}
          />
        ))}
        <StatCard label="Open incidents" value={counts?.openIncidents ?? '—'} />
        <StatCard label="Triggered" value={counts?.byStatus.TRIGGERED ?? '—'} />
        <StatCard label="Acknowledged" value={counts?.byStatus.ACKNOWLEDGED ?? '—'} />
        <StatCard label="Resolved" value={counts?.byStatus.RESOLVED ?? '—'} tone="success" />
      </div>
      {counts && counts.byService.length > 0 && (
        <section className={styles.panel} aria-label="Alerts by service">
          <h2>By service</h2>
          <ul className={styles.links}>
            {counts.byService.map((entry) => (
              <li key={entry.service}>
                <Badge>
                  {entry.service}: {entry.count}
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
      <DataTable
        caption="Alert history"
        hideCaption
        columns={columns}
        rows={[...(list.data?.items ?? [])]}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.summary}
        loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
        error={list.isError ? describeOpsFailure(list.error, 'load').message : false}
        onRetry={() => void list.refetch()}
        showColumnToggle={false}
        pagination={
          list.data
            ? {
                page: paging.page,
                pageSize: paging.pageSize,
                totalItems: list.data.page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  setPaging((current) => ({ ...current, page: next }));
                },
                onPageSizeChange: (next) => {
                  setPaging({ page: 1, pageSize: next });
                },
              }
            : undefined
        }
        emptyState={
          <EmptyState
            icon={BellRing}
            title="No alerts"
            description="Nothing matches these filters in this time range."
          />
        }
      />
    </div>
  );
}
