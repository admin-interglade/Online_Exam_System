import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';

import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useBroadcastFailedDeliveries } from '@/hooks/use-broadcast-queries';
import { type BroadcastChannel, type FailedDelivery } from '@/types/broadcasts';

import { CHANNEL_LABEL, formatCount, formatDateTime, orDash } from '../broadcast-labels';

import styles from '../Broadcasts.module.css';

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

/** Deliveries that failed or were never sent, with the reason. Contacts arrive masked. */
export function FailedDeliveries({
  broadcastId,
  channels,
  timeZone,
}: {
  broadcastId: string;
  channels: readonly BroadcastChannel[];
  timeZone: string;
}) {
  const [channel, setChannel] = useState<BroadcastChannel | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZE_OPTIONS[0]);
  const failed = useBroadcastFailedDeliveries(broadcastId, { channel, page, pageSize });
  const meta = failed.data?.page;

  const columns: DataTableColumn<FailedDelivery>[] = [
    {
      id: 'student',
      header: 'Student',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <span className={styles.name}>{orDash(item.studentName)}</span>
          <span className={styles.muted}>{item.recipient}</span>
        </span>
      ),
    },
    { id: 'channel', header: 'Channel', cell: (item) => CHANNEL_LABEL[item.channel] },
    {
      id: 'state',
      header: 'Outcome',
      cell: (item) =>
        item.state === 'SKIPPED' ? (
          <Badge tone="neutral">Not sent</Badge>
        ) : (
          <Badge tone="error">Failed</Badge>
        ),
    },
    { id: 'reason', header: 'Reason', cell: (item) => item.reason },
    {
      id: 'retryCount',
      header: 'Retries',
      align: 'end',
      cell: (item) => (item.retryCount === null ? '—' : formatCount(item.retryCount)),
    },
    {
      id: 'createdAt',
      header: 'Recorded',
      cell: (item) => formatDateTime(item.createdAt, timeZone),
    },
  ];

  return (
    <DataTable
      caption="Failed deliveries"
      hideCaption
      columns={columns}
      rows={failed.data?.items ?? []}
      getRowId={(item) => item.id}
      getRowLabel={(item) => item.studentName ?? item.recipient}
      showColumnToggle={false}
      loading={failed.isPending || (failed.isPlaceholderData && failed.isFetching)}
      error={failed.isError ? 'The failed deliveries could not be loaded.' : false}
      onRetry={() => void failed.refetch()}
      pagination={
        meta
          ? {
              page,
              pageSize,
              totalItems: meta.totalItems,
              pageSizeOptions: PAGE_SIZE_OPTIONS,
              onPageChange: setPage,
              onPageSizeChange: (next) => {
                setPageSize(next);
                setPage(1);
              },
            }
          : undefined
      }
      toolbar={
        <div className={styles.toolbarFooter}>
          <Select
            label="Channel"
            options={channels.map((code) => ({ value: code, label: CHANNEL_LABEL[code] }))}
            value={channel}
            placeholder="All channels"
            clearable
            onChange={(value) => {
              setChannel(value as BroadcastChannel | null);
              setPage(1);
            }}
          />
          <span className={styles.muted} role="status">
            {meta
              ? `${formatCount(meta.totalItems)} ${meta.totalItems === 1 ? 'delivery' : 'deliveries'} failed or not sent`
              : ''}
          </span>
        </div>
      }
      emptyState={
        <EmptyState
          icon={CheckCircle2}
          title="No failed deliveries"
          description={
            channel
              ? 'Nothing failed on this channel.'
              : 'Every delivery so far was sent or is still waiting.'
          }
        />
      }
    />
  );
}
