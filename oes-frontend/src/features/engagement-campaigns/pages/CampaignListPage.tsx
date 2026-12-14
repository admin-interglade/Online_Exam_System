import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { BellRing, Plus, Search, SearchX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { Toggle } from '@/components/inputs/Toggle';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useCampaigns } from '@/hooks/use-engagement';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type Campaign,
  CAMPAIGN_STATUSES,
  type CampaignListQuery,
  TRIGGER_TYPES,
} from '@/types/engagement';
import { formatDisplayDay } from '@/utils/display-day';

import { CampaignStatusBadge } from '../components/CampaignStatusBadge';
import { StatusToggleDialog, type StatusToggleTarget } from '../components/StatusToggleDialog';
import { channelList, formatCount, STATUS_STYLE, TRIGGER_LABEL } from '../engagement-labels';
import {
  DEFAULT_QUERY,
  hasFilters,
  PAGE_SIZE_OPTIONS,
  readQuery,
  SEARCH_LIMIT,
  writeQuery,
} from '../list-model';
import { CAMPAIGN_PATHS, type ListReturnState } from '../paths';

import styles from '../EngagementCampaigns.module.css';

const STATUS_OPTIONS = CAMPAIGN_STATUSES.map((value) => ({
  value,
  label: STATUS_STYLE[value].label,
}));
const TRIGGER_OPTIONS = TRIGGER_TYPES.map((value) => ({ value, label: TRIGGER_LABEL[value] }));

/** Every campaign of the organization; search, filters and page live in the URL. */
export function CampaignListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const can = useAccess();
  const canManage = can({ allPermissions: ['engagement-campaigns:manage'] });
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  const campaigns = useCampaigns(query);
  const [text, setText] = useState(query.q);
  const debounced = useDebouncedValue(text);
  const [toggleTarget, setToggleTarget] = useState<StatusToggleTarget | null>(null);

  const update = (changes: Partial<CampaignListQuery>, resetPage = true) => {
    setSearchParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
      replace: true,
    });
  };
  useEffect(() => {
    if (debounced !== query.q) update({ q: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to the debounced text only
  }, [debounced]);

  const returnState: ListReturnState = { listSearch: search };
  const filtered = hasFilters(query);
  const page = campaigns.data;
  const loadError = campaigns.isError ? normalizeApiError(campaigns.error) : null;
  const clear = () => {
    setText('');
    setSearchParams(writeQuery(DEFAULT_QUERY), { replace: true });
  };

  const columns: DataTableColumn<Campaign>[] = [
    {
      id: 'name',
      header: 'Campaign',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <Link to={CAMPAIGN_PATHS.detail(item.id)} state={returnState} className={styles.name}>
            {item.name}
          </Link>
          <span className={styles.muted}>{channelList(item.channels)}</span>
        </span>
      ),
    },
    { id: 'trigger', header: 'Trigger', cell: (item) => TRIGGER_LABEL[item.triggerType] },
    {
      id: 'status',
      header: 'Status',
      cell: (item) => <CampaignStatusBadge status={item.status} />,
    },
    {
      id: 'toggle',
      header: 'Active',
      hideable: false,
      cell: (item) => (
        <Toggle
          label={<span className="srOnly">{`Active: ${item.name}`}</span>}
          checked={item.status === 'ACTIVE'}
          disabled={!canManage || item.status === 'ENDED'}
          onChange={() => {
            setToggleTarget({ id: item.id, name: item.name, status: statusOf(item) });
          }}
        />
      ),
    },
    {
      id: 'dates',
      header: 'Runs',
      cell: (item) =>
        `${formatDisplayDay(item.startDate)}${item.endDate ? ` to ${formatDisplayDay(item.endDate)}` : ' onwards'}`,
    },
    {
      id: 'sent',
      header: 'Sent',
      align: 'end',
      cell: (item) => (item.performance ? formatCount(item.performance.sent) : '—'),
    },
    {
      id: 'delivered',
      header: 'Delivered',
      align: 'end',
      cell: (item) => (item.performance ? formatCount(item.performance.delivered) : '—'),
    },
    {
      id: 'opened',
      header: 'Opened',
      align: 'end',
      cell: (item) => (item.performance ? formatCount(item.performance.opened) : '—'),
    },
    {
      id: 'registered',
      header: 'Re-registered',
      align: 'end',
      cell: (item) =>
        item.performance ? formatCount(item.performance.reRegistrationCompleted) : '—',
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader
        title="Engagement campaigns"
        description="Reminders and messages that encourage students who have not qualified yet."
        actions={
          canManage ? (
            <Button
              leadingIcon={<Plus aria-hidden="true" />}
              onClick={() => void navigate(CAMPAIGN_PATHS.create, { state: returnState })}
            >
              New campaign
            </Button>
          ) : undefined
        }
      />
      <DataTable
        caption="Engagement campaigns"
        hideCaption
        columns={columns}
        rows={page?.items ?? []}
        getRowId={(item) => item.id}
        getRowLabel={(item) => item.name}
        loading={campaigns.isPending || (campaigns.isPlaceholderData && campaigns.isFetching)}
        error={
          loadError
            ? loadError.kind === 'forbidden'
              ? 'You do not have permission to view campaigns.'
              : loadError.kind === 'validation'
                ? 'The server did not accept these filters. Clear them and try again.'
                : 'The campaigns could not be loaded.'
            : false
        }
        onRetry={() => void campaigns.refetch()}
        pagination={
          page
            ? {
                page: query.page,
                pageSize: query.pageSize,
                totalItems: page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  update({ page: next }, false);
                },
                onPageSizeChange: (next) => {
                  update({ pageSize: next });
                },
              }
            : undefined
        }
        rowActions={(item) => [
          {
            id: 'view',
            label: 'View details',
            onSelect: () => void navigate(CAMPAIGN_PATHS.detail(item.id), { state: returnState }),
          },
          ...(canManage
            ? [
                {
                  id: 'edit',
                  label: 'Edit',
                  onSelect: () =>
                    void navigate(CAMPAIGN_PATHS.edit(item.id), { state: returnState }),
                },
              ]
            : []),
        ]}
        toolbar={
          <div className={styles.column}>
            <div className={styles.toolbar}>
              <TextInput
                label="Search"
                type="search"
                placeholder="Campaign name"
                prefix={<Search aria-hidden="true" />}
                maxLength={SEARCH_LIMIT}
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                }}
              />
              <Select
                label="Status"
                options={STATUS_OPTIONS}
                value={query.status}
                placeholder="All statuses"
                clearable
                onChange={(value) => {
                  update({ status: value as CampaignListQuery['status'] });
                }}
              />
              <Select
                label="Trigger"
                options={TRIGGER_OPTIONS}
                value={query.triggerType}
                placeholder="All triggers"
                clearable
                onChange={(value) => {
                  update({ triggerType: value as CampaignListQuery['triggerType'] });
                }}
              />
            </div>
            <div className={styles.toolbarFooter}>
              <span className={styles.muted} role="status">
                {page
                  ? `${formatCount(page.totalItems)} ${page.totalItems === 1 ? 'campaign' : 'campaigns'}${filtered ? ' match' : ''}`
                  : ''}
              </span>
              {filtered && (
                <Button variant="link" onClick={clear}>
                  Clear search and filters
                </Button>
              )}
            </div>
          </div>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No campaigns match"
              description="Try a different search or clear the filters."
              action={
                <Button variant="secondary" onClick={clear}>
                  Clear search and filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={BellRing}
              title="No campaigns yet"
              description="Create a campaign to remind students about materials, practice and their next attempt."
              action={
                canManage ? (
                  <Button onClick={() => void navigate(CAMPAIGN_PATHS.create)}>New campaign</Button>
                ) : undefined
              }
            />
          )
        }
      />
      <StatusToggleDialog
        target={toggleTarget}
        onClose={() => {
          setToggleTarget(null);
        }}
      />
    </div>
  );
}

/** Only an active campaign is paused; every other one that can be switched on is activated. */
function statusOf(campaign: Campaign): StatusToggleTarget['status'] {
  return campaign.status === 'ACTIVE'
    ? 'ACTIVE'
    : campaign.status === 'PAUSED'
      ? 'PAUSED'
      : 'DRAFT';
}
