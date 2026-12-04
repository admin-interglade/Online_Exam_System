import { useState } from 'react';
import { Plus, Search, TicketPercent } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useCoupons, useSetCouponStatus } from '@/hooks/use-fee-configuration';
import { useSchools } from '@/hooks/use-school-queries';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type ConfigStatus,
  type Coupon,
  type CouponQuery,
  type DiscountType,
} from '@/types/fee-configuration';

import { FEE_CONFIGURATION_MANAGE } from '../access';
import { ConfigTabs } from '../components/ConfigTabs';
import { CouponDialog } from '../components/CouponDialog';
import { StatusChangeDialog, type StatusChangeTarget } from '../components/StatusChangeDialog';
import {
  DISCOUNT_TYPE_OPTIONS,
  formatDiscount,
  formatInstant,
  formatUsage,
  STATUS_OPTIONS,
  STATUS_TEXT,
  statusErrorText,
} from '../fee-model';

import styles from '../FeeConfiguration.module.css';

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

const COLUMNS: DataTableColumn<Coupon>[] = [
  {
    id: 'code',
    header: 'Code',
    hideable: false,
    cell: (coupon) => <span className={styles.code}>{coupon.code}</span>,
  },
  { id: 'discount', header: 'Discount', cell: formatDiscount },
  {
    id: 'validity',
    header: 'Valid',
    cell: (coupon) => `${formatInstant(coupon.validFrom)} – ${formatInstant(coupon.validTo)}`,
  },
  { id: 'usage', header: 'Usage', cell: formatUsage },
  {
    id: 'schools',
    header: 'Schools',
    cell: (coupon) =>
      coupon.schoolIds.length === 0
        ? 'All schools'
        : `${String(coupon.schoolIds.length)} school${coupon.schoolIds.length === 1 ? '' : 's'}`,
  },
  {
    id: 'status',
    header: 'Status',
    cell: (coupon) => (
      <Badge tone={STATUS_TEXT[coupon.status].tone} dot>
        {STATUS_TEXT[coupon.status].label}
      </Badge>
    ),
  },
];

/** Active schools for the restriction picker (the list API caps a page at 100). */
function CouponDialogWithSchools(props: {
  coupon: Coupon | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const schools = useSchools({
    q: '',
    status: 'ACTIVE',
    board: null,
    state: null,
    city: '',
    page: 1,
    pageSize: 100,
    sort: { field: 'name', direction: 'asc' },
  });
  return (
    <CouponDialog
      {...props}
      schools={
        schools.data
          ? schools.data.items.map((school) => ({
              value: school.id,
              label: `${school.name} (${school.code})`,
            }))
          : schools.isError
            ? null
            : []
      }
    />
  );
}

/** Discount coupons: percentage or flat, validity, usage limits and school restrictions. */
export function CouponsPage() {
  const can = useAccess();
  const mayManage = can(FEE_CONFIGURATION_MANAGE);
  const [searchText, setSearchText] = useState('');
  const q = useDebouncedValue(searchText).trim();
  const [status, setStatus] = useState<ConfigStatus | null>(null);
  const [discountType, setDiscountType] = useState<DiscountType | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZE_OPTIONS[1]);
  const query: CouponQuery = { page, pageSize, q, status, discountType };
  const coupons = useCoupons(query);
  const setCouponStatus = useSetCouponStatus();

  const [editing, setEditing] = useState<Coupon | 'new' | null>(null);
  const [statusTarget, setStatusTarget] = useState<StatusChangeTarget | null>(null);
  const [message, setMessage] = useState<{ status: 'success' | 'error'; text: string } | null>(
    null,
  );
  const filtered = q !== '' || status !== null || discountType !== null;

  const changeStatus = async (target: StatusChangeTarget) => {
    try {
      await setCouponStatus.mutateAsync({ id: target.id, status: target.next });
      setMessage({
        status: 'success',
        text: `${target.next === 'ACTIVE' ? 'Activated' : 'Deactivated'} ${target.name}.`,
      });
    } catch (failure: unknown) {
      setMessage({ status: 'error', text: statusErrorText(normalizeApiError(failure)) });
    } finally {
      setStatusTarget(null);
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Fees and coupons"
        description="Set registration and re-attempt fees for each category and exam cycle, and manage discount coupons."
        actions={
          mayManage ? (
            <Button
              leadingIcon={<Plus aria-hidden="true" />}
              onClick={() => {
                setEditing('new');
              }}
            >
              Create coupon
            </Button>
          ) : undefined
        }
      />
      <ConfigTabs />

      {message && (
        <Alert
          status={message.status}
          title={message.status === 'success' ? 'Saved' : 'Not changed'}
          onDismiss={() => {
            setMessage(null);
          }}
        >
          {message.text}
        </Alert>
      )}

      <DataTable
        caption="Discount coupons"
        hideCaption
        columns={COLUMNS}
        rows={coupons.data?.items ?? []}
        getRowId={(coupon) => coupon.id}
        getRowLabel={(coupon) => `coupon ${coupon.code}`}
        loading={coupons.isPending || (coupons.isPlaceholderData && coupons.isFetching)}
        error={
          coupons.isError
            ? coupons.error.kind === 'forbidden'
              ? 'You do not have permission to view coupons.'
              : 'The coupons could not be loaded.'
            : false
        }
        onRetry={() => void coupons.refetch()}
        toolbar={
          <div className={styles.toolbar}>
            <TextInput
              label="Search"
              type="search"
              placeholder="Coupon code"
              prefix={<Search aria-hidden="true" />}
              maxLength={32}
              value={searchText}
              onChange={(event) => {
                setSearchText(event.target.value);
                setPage(1);
              }}
            />
            <Select
              label="Status"
              options={STATUS_OPTIONS}
              value={status}
              placeholder="All statuses"
              clearable
              onChange={(value) => {
                setStatus(value as ConfigStatus | null);
                setPage(1);
              }}
            />
            <Select
              label="Discount type"
              options={DISCOUNT_TYPE_OPTIONS}
              value={discountType}
              placeholder="All types"
              clearable
              onChange={(value) => {
                setDiscountType(value as DiscountType | null);
                setPage(1);
              }}
            />
          </div>
        }
        rowActions={
          mayManage
            ? (coupon) => [
                {
                  id: 'edit',
                  label: 'Edit',
                  onSelect: () => {
                    setEditing(coupon);
                  },
                },
                {
                  id: 'status',
                  label: coupon.status === 'ACTIVE' ? 'Deactivate' : 'Activate',
                  tone: coupon.status === 'ACTIVE' ? 'danger' : undefined,
                  onSelect: () => {
                    setStatusTarget({
                      id: coupon.id,
                      name: `coupon ${coupon.code}`,
                      next: coupon.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                    });
                  },
                },
              ]
            : undefined
        }
        emptyState={
          <EmptyState
            icon={TicketPercent}
            title={filtered ? 'No coupons match' : 'No coupons yet'}
            description={
              filtered
                ? 'Try a different code, status or discount type.'
                : 'Create a coupon to offer a percentage or flat discount.'
            }
          />
        }
        pagination={
          coupons.data?.totalItems !== null && coupons.data?.totalItems !== undefined
            ? {
                page,
                pageSize,
                totalItems: coupons.data.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: setPage,
                onPageSizeChange: (next) => {
                  setPageSize(next);
                  setPage(1);
                },
              }
            : undefined
        }
      />

      {editing && (
        <CouponDialogWithSchools
          coupon={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
          onSaved={() => {
            setMessage({
              status: 'success',
              text: editing === 'new' ? 'Coupon created.' : 'Coupon updated.',
            });
            setEditing(null);
          }}
        />
      )}
      <StatusChangeDialog
        target={statusTarget}
        onConfirm={changeStatus}
        onCancel={() => {
          setStatusTarget(null);
        }}
      />
    </div>
  );
}
