import { useState } from 'react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useConfigurationHistory } from '@/hooks/use-configuration-queries';
import {
  type ConfigurationSetting,
  type HistoryEntry,
  type HistoryQuery,
} from '@/types/configuration';

import { formatValue } from '../setting-model';

import styles from '../SystemSettings.module.css';

const INITIAL: HistoryQuery = {
  key: null,
  administratorId: null,
  from: null,
  to: null,
  outcome: null,
  page: 1,
  pageSize: 20,
};

/** Read-only configuration change history. Loads on its own; a failure never blocks settings. */
export function ChangeHistory({ settings }: { settings: readonly ConfigurationSetting[] }) {
  const [query, setQuery] = useState<HistoryQuery>(INITIAL);
  const history = useConfigurationHistory(query);
  const update = (changes: Partial<HistoryQuery>) => {
    setQuery((previous) => ({ ...previous, ...changes, page: changes.page ?? 1 }));
  };
  const byKey = new Map(settings.map((setting) => [setting.key, setting]));
  const show = (entry: HistoryEntry, value: HistoryEntry['newValue']) => {
    if (entry.restricted) return 'Hidden';
    const setting = byKey.get(entry.key);
    if (value === null) return entry.outcome === 'FAILURE' ? '—' : 'Default';
    return setting ? formatValue(setting, value) : String(value);
  };

  const columns: DataTableColumn<HistoryEntry>[] = [
    { id: 'setting', header: 'Setting', hideable: false, cell: (entry) => entry.label },
    { id: 'key', header: 'Key', defaultHidden: true, cell: (entry) => entry.key },
    { id: 'previous', header: 'Previous value', cell: (entry) => show(entry, entry.previousValue) },
    { id: 'new', header: 'New value', cell: (entry) => show(entry, entry.newValue) },
    {
      id: 'admin',
      header: 'Administrator',
      cell: (entry) => entry.administrator.name ?? 'Unknown',
    },
    {
      id: 'time',
      header: 'Time',
      cell: (entry) =>
        new Date(entry.changedAt).toLocaleString('en-IN', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }),
    },
    {
      id: 'outcome',
      header: 'Outcome',
      cell: (entry) =>
        entry.outcome === 'SUCCESS' ? (
          <Badge tone="success">Applied</Badge>
        ) : (
          <span className={styles.meta}>
            <Badge tone="error">Rejected</Badge>
            {entry.failureReason && <span className={styles.muted}>{entry.failureReason}</span>}
          </span>
        ),
    },
  ];

  const filtered =
    query.key !== null ||
    query.administratorId !== null ||
    query.from !== null ||
    query.to !== null ||
    query.outcome !== null;
  return (
    <Card
      as="section"
      aria-label="Change history"
      title="Change history"
      description="Every change and rejected attempt, newest first. Read-only."
    >
      <DataTable
        caption="Configuration change history"
        hideCaption
        columns={columns}
        rows={history.data?.items ?? []}
        getRowId={(entry) => entry.id}
        getRowLabel={(entry) => entry.label}
        loading={history.isPending || (history.isPlaceholderData && history.isFetching)}
        error={history.isError ? 'The change history could not be loaded.' : false}
        onRetry={() => void history.refetch()}
        pagination={
          history.data
            ? {
                page: query.page,
                pageSize: query.pageSize,
                totalItems: history.data.page.totalItems,
                pageSizeOptions: [10, 20, 50],
                onPageChange: (page) => {
                  update({ page });
                },
                onPageSizeChange: (pageSize) => {
                  update({ pageSize });
                },
              }
            : undefined
        }
        toolbar={
          <div className={styles.filters}>
            <Select
              label="Setting"
              searchable
              clearable
              placeholder="All settings"
              options={settings.map((setting) => ({ value: setting.key, label: setting.label }))}
              value={query.key}
              onChange={(key) => {
                update({ key });
              }}
            />
            <Select
              label="Administrator"
              clearable
              placeholder="Everyone"
              options={(history.data?.administrators ?? []).map((admin) => ({
                value: admin.id,
                label: admin.name ?? 'Unnamed administrator',
              }))}
              value={query.administratorId}
              onChange={(administratorId) => {
                update({ administratorId });
              }}
            />
            <DatePicker
              label="From"
              value={query.from}
              max={query.to ?? undefined}
              onChange={(from) => {
                update({ from });
              }}
            />
            <DatePicker
              label="To"
              value={query.to}
              min={query.from ?? undefined}
              onChange={(to) => {
                update({ to });
              }}
            />
            <Select
              label="Outcome"
              clearable
              placeholder="All"
              options={[
                { value: 'SUCCESS', label: 'Applied' },
                { value: 'FAILURE', label: 'Rejected' },
              ]}
              value={query.outcome}
              onChange={(outcome) => {
                update({ outcome: outcome as HistoryQuery['outcome'] });
              }}
            />
          </div>
        }
        emptyState={
          <EmptyState
            title={filtered ? 'No changes match' : 'No changes yet'}
            description={filtered ? 'Change or clear the filters.' : 'Saved changes appear here.'}
          />
        }
      />
    </Card>
  );
}
