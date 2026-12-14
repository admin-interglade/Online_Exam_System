import { useMemo, useState } from 'react';
import { Download, FileText, Megaphone, Search } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import {
  useAdmitCards,
  useGenerateAdmitCards,
  usePublishAdmitCards,
  useShortlistConfig,
} from '@/hooks/use-level-3';
import { level3AdminService } from '@/services/level-3/level-3-service';
import {
  type AdminAdmitCard,
  type AdmitCardQuery,
  type AdmitCardStatus,
  BULK_DOWNLOAD_MAX,
} from '@/types/level-3';

import { LEVEL_3_MANAGE } from '../access';
import {
  CARD_OPTIONS,
  CARD_TEXT,
  describeLevel3Failure,
  formatInstant,
  type Level3Failure,
  PAGE_SIZE_OPTIONS,
  saveBlob,
} from '../level-3-model';
import { Feedback } from './Feedback';

import styles from '../Level3.module.css';

/** The row key: bulk download and generation address cards by their allocation. */
const keyOf = (card: AdminAdmitCard) => card.allocationId ?? card.id;

/**
 * Admit cards: generate for the allocations, publish so students can download, and download one
 * or many as PDF. A card is only usable by a student once published and attendance is confirmed.
 */
export function AdmitCardsTab({ examId }: { examId: string }) {
  const can = useAccess();
  const manage = can(LEVEL_3_MANAGE);
  const config = useShortlistConfig(examId);
  const generate = useGenerateAdmitCards(examId);
  const publish = usePublishAdmitCards(examId);
  const [filters, setFilters] = useState<{
    status: AdmitCardStatus | null;
    page: number;
    pageSize: number;
  }>({ status: null, page: 1, pageSize: PAGE_SIZE_OPTIONS[0] });
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText).trim();
  const query = useMemo<AdmitCardQuery>(
    () => ({ examId, search, ...filters }),
    [examId, search, filters],
  );
  const list = useAdmitCards(query);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Level3Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reset = () => {
    setFailure(null);
    setNotice(null);
  };

  const runGenerate = (allocationIds: readonly string[]) => {
    reset();
    generate.mutate(allocationIds, {
      onSuccess: (result) => {
        setNotice(
          `${String(result.generated)} admit cards generated, ${String(result.alreadyExisting)} already existed${
            result.skipped.length > 0 ? `, ${String(result.skipped.length)} skipped` : ''
          }.`,
        );
      },
      onError: (error) => {
        setFailure(describeLevel3Failure(error, 'cards'));
      },
    });
  };

  const runPublish = () => {
    reset();
    publish.mutate(undefined, {
      onSuccess: (result) => {
        setNotice(
          `${String(result.published)} admit cards published. ${String(result.notified)} students were notified.`,
        );
      },
      onError: (error) => {
        setFailure(describeLevel3Failure(error, 'publish'));
      },
    });
  };

  const download = async (task: () => Promise<Blob>, fileName: string) => {
    reset();
    setBusy(true);
    try {
      saveBlob(await task(), fileName);
    } catch (error) {
      setFailure(describeLevel3Failure(error, 'download'));
    } finally {
      setBusy(false);
    }
  };

  const columns: DataTableColumn<AdminAdmitCard>[] = [
    {
      id: 'student',
      header: 'Student',
      hideable: false,
      cell: (card) => (
        <span className={styles.stack}>
          <span className={styles.name}>{card.studentName}</span>
          <span className={styles.muted}>{card.rollNumber ?? ''}</span>
        </span>
      ),
    },
    { id: 'number', header: 'Admit card', cell: (card) => card.admitCardNumber },
    { id: 'version', header: 'Version', cell: (card) => card.documentVersion },
    {
      id: 'status',
      header: 'Status',
      cell: (card) => (
        <Badge tone={CARD_TEXT[card.status].tone} dot>
          {CARD_TEXT[card.status].label}
        </Badge>
      ),
    },
    { id: 'generated', header: 'Generated', cell: (card) => formatInstant(card.generatedAt) },
    { id: 'published', header: 'Published', cell: (card) => formatInstant(card.publishedAt) },
  ];

  const published = config.data?.admitCardsPublishedAt ?? null;
  return (
    <div className={styles.section}>
      <Feedback failure={failure} notice={notice} />
      <div className={styles.actions}>
        {manage && (
          <>
            <Button
              leadingIcon={<FileText aria-hidden="true" />}
              loading={generate.isPending}
              onClick={() => {
                runGenerate([]);
              }}
            >
              Generate admit cards
            </Button>
            <Button
              variant="secondary"
              leadingIcon={<Megaphone aria-hidden="true" />}
              loading={publish.isPending}
              onClick={runPublish}
            >
              Publish admit cards
            </Button>
          </>
        )}
        {published && <span className={styles.muted}>Published {formatInstant(published)}</span>}
      </div>
      <DataTable
        caption="Level 3 admit cards"
        hideCaption
        columns={columns}
        rows={[...(list.data?.items ?? [])]}
        getRowId={keyOf}
        getRowLabel={(card) => card.studentName}
        loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
        error={list.isError ? describeLevel3Failure(list.error, 'load').message : false}
        onRetry={() => void list.refetch()}
        showColumnToggle={false}
        selection={{ selectedIds: selected, onSelectionChange: setSelected }}
        bulkActions={(ids) => (
          <>
            {manage && (
              <Button
                size="sm"
                variant="secondary"
                loading={generate.isPending}
                onClick={() => {
                  runGenerate([...ids]);
                }}
              >
                Generate selected
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              leadingIcon={<Download aria-hidden="true" />}
              loading={busy}
              disabled={ids.size > BULK_DOWNLOAD_MAX}
              onClick={() => {
                void download(
                  () => level3AdminService.bulkDownload(examId, [...ids]),
                  'level-3-admit-cards.zip',
                );
              }}
            >
              {ids.size > BULK_DOWNLOAD_MAX
                ? `Select at most ${String(BULK_DOWNLOAD_MAX)}`
                : 'Download selected'}
            </Button>
          </>
        )}
        rowActions={(card) =>
          card.status === 'SUPERSEDED' || card.status === 'CANCELLED'
            ? []
            : [
                {
                  id: 'download',
                  label: 'Download PDF',
                  onSelect: () => {
                    void download(
                      () => level3AdminService.downloadAdmitCard(card.id),
                      `admit-card-${card.rollNumber ?? card.admitCardNumber}.pdf`,
                    );
                  },
                },
              ]
        }
        toolbar={
          <div className={styles.toolbar}>
            <TextInput
              label="Search"
              type="search"
              placeholder="Name or roll number"
              prefix={<Search aria-hidden="true" />}
              maxLength={100}
              value={searchText}
              onChange={(event) => {
                setSearchText(event.target.value);
                setFilters((current) => ({ ...current, page: 1 }));
              }}
            />
            <Select
              label="Status"
              options={CARD_OPTIONS}
              value={filters.status}
              placeholder="All"
              clearable
              onChange={(value) => {
                setFilters((current) => ({
                  ...current,
                  page: 1,
                  status: value as AdmitCardStatus | null,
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
            icon={FileText}
            title="No admit cards yet"
            description="Allocate students to venues first, then generate their admit cards."
          />
        }
      />
    </div>
  );
}
