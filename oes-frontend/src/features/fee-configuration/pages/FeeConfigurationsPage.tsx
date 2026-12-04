import { useMemo, useState } from 'react';
import { Plus, Wallet } from 'lucide-react';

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
import { useFeeConfigurations, useSetFeeStatus } from '@/hooks/use-fee-configuration';
import { useExamCategories } from '@/hooks/use-public-site-queries';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type ConfigStatus,
  type FeeConfiguration,
  type FeeConfigurationQuery,
} from '@/types/fee-configuration';

import { FEE_CONFIGURATION_MANAGE } from '../access';
import { ConfigTabs } from '../components/ConfigTabs';
import { FeeConfigurationDialog } from '../components/FeeConfigurationDialog';
import { StatusChangeDialog, type StatusChangeTarget } from '../components/StatusChangeDialog';
import {
  formatEffective,
  formatMoney,
  STATUS_OPTIONS,
  STATUS_TEXT,
  statusErrorText,
} from '../fee-model';

import styles from '../FeeConfiguration.module.css';

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;
/** Shown for amounts in forms until a configuration tells the backend's currency. */
const FALLBACK_CURRENCY = 'INR';

/** Registration and re-attempt fees per category and exam cycle, with effective dates. */
export function FeeConfigurationsPage() {
  const can = useAccess();
  const mayManage = can(FEE_CONFIGURATION_MANAGE);
  const categories = useExamCategories();
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [status, setStatus] = useState<ConfigStatus | null>(null);
  const [cycleText, setCycleText] = useState('');
  const examCycleId = useDebouncedValue(cycleText).trim();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZE_OPTIONS[1]);
  const query: FeeConfigurationQuery = { page, pageSize, categoryId, examCycleId, status };
  const fees = useFeeConfigurations(query);
  const setFeeStatus = useSetFeeStatus();

  const [editing, setEditing] = useState<FeeConfiguration | 'new' | null>(null);
  const [statusTarget, setStatusTarget] = useState<StatusChangeTarget | null>(null);
  const [message, setMessage] = useState<{ status: 'success' | 'error'; text: string } | null>(
    null,
  );

  const categoryOptions = useMemo(
    () => (categories.data ?? []).map((category) => ({ value: category.id, label: category.name })),
    [categories.data],
  );
  const categoryName = (fee: FeeConfiguration) =>
    fee.categoryName ??
    categoryOptions.find((option) => option.value === fee.categoryId)?.label ??
    fee.categoryId;
  const items = fees.data?.items ?? [];
  const currency = items[0]?.currency ?? FALLBACK_CURRENCY;
  const filtered = categoryId !== null || status !== null || examCycleId !== '';

  const columns: DataTableColumn<FeeConfiguration>[] = [
    { id: 'category', header: 'Category', hideable: false, cell: categoryName },
    {
      id: 'examCycle',
      header: 'Exam cycle',
      cell: (fee) => fee.examCycleName ?? fee.examCycleId,
    },
    {
      id: 'registrationFee',
      header: 'Registration fee',
      align: 'end',
      cell: (fee) => formatMoney(fee.registrationFee, fee.currency),
    },
    {
      id: 'reattemptFee',
      header: 'Re-attempt fee',
      align: 'end',
      cell: (fee) => formatMoney(fee.reattemptFee, fee.currency),
    },
    {
      id: 'effective',
      header: 'Effective dates',
      cell: (fee) => formatEffective(fee.effectiveFrom, fee.effectiveTo),
    },
    {
      id: 'status',
      header: 'Status',
      cell: (fee) => (
        <Badge tone={STATUS_TEXT[fee.status].tone} dot>
          {STATUS_TEXT[fee.status].label}
        </Badge>
      ),
    },
  ];

  const changeStatus = async (target: StatusChangeTarget) => {
    try {
      await setFeeStatus.mutateAsync({ id: target.id, status: target.next });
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

  const loadError = fees.isError
    ? fees.error.kind === 'forbidden'
      ? 'You do not have permission to view fee configurations.'
      : 'The fee configurations could not be loaded.'
    : false;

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
              Add fee configuration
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
        caption="Registration fee configurations"
        hideCaption
        columns={columns}
        rows={items}
        getRowId={(fee) => fee.id}
        getRowLabel={(fee) => `${categoryName(fee)} ${fee.examCycleId}`}
        loading={fees.isPending || (fees.isPlaceholderData && fees.isFetching)}
        error={loadError}
        onRetry={() => void fees.refetch()}
        toolbar={
          <div className={styles.toolbar}>
            <Select
              label="Category"
              options={categoryOptions}
              value={categoryId}
              placeholder="All categories"
              clearable
              disabled={!categories.data}
              onChange={(value) => {
                setCategoryId(value);
                setPage(1);
              }}
            />
            <TextInput
              label="Exam cycle ID"
              type="search"
              value={cycleText}
              maxLength={64}
              onChange={(event) => {
                setCycleText(event.target.value);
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
          </div>
        }
        rowActions={
          mayManage
            ? (fee) => [
                {
                  id: 'edit',
                  label: 'Edit',
                  onSelect: () => {
                    setEditing(fee);
                  },
                },
                {
                  id: 'status',
                  label: fee.status === 'ACTIVE' ? 'Deactivate' : 'Activate',
                  tone: fee.status === 'ACTIVE' ? 'danger' : undefined,
                  onSelect: () => {
                    setStatusTarget({
                      id: fee.id,
                      name: `the fee for ${categoryName(fee)} · ${fee.examCycleId}`,
                      next: fee.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                    });
                  },
                },
              ]
            : undefined
        }
        emptyState={
          <EmptyState
            icon={Wallet}
            title={filtered ? 'No fee configurations match' : 'No fee configurations yet'}
            description={
              filtered
                ? 'Try a different category, exam cycle or status.'
                : 'Add a fee configuration so students see the right amount to pay.'
            }
          />
        }
        pagination={
          fees.data?.totalItems !== null && fees.data?.totalItems !== undefined
            ? {
                page,
                pageSize,
                totalItems: fees.data.totalItems,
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
        <FeeConfigurationDialog
          fee={editing === 'new' ? null : editing}
          categories={categoryOptions}
          currency={editing === 'new' ? currency : editing.currency}
          onClose={() => {
            setEditing(null);
          }}
          onSaved={() => {
            setMessage({
              status: 'success',
              text: editing === 'new' ? 'Fee configuration added.' : 'Fee configuration updated.',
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
