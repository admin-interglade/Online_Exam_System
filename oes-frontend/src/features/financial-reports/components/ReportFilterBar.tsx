import { useState } from 'react';
import { Filter, FilterX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { DatePicker } from '@/components/inputs/DatePicker';
import { Select } from '@/components/inputs/Select';
import { humanizeStatus } from '@/features/dashboards/portal-admin/format';
import { formatMethod, PURPOSE_LABELS } from '@/features/organization-revenue/format';
import { validateRange } from '@/features/organization-revenue/revenue-model';
import {
  type FinancialReportOptions,
  type ReportFilters,
  type ReportType,
} from '@/types/financial-reports';
import { type PaymentStatus, type Purpose } from '@/types/organization-revenue';

import { countActiveFilters, NO_REPORT_FILTERS } from '../report-model';

import styles from '../FinancialReports.module.css';

interface ReportFilterBarProps {
  report: ReportType;
  options: FinancialReportOptions;
  filters: ReportFilters;
  onApply: (filters: ReportFilters) => void;
}

/**
 * Report filters. Changes are drafted and applied together; an invalid period is caught before
 * any request. Exam cycle and offline payment mode are shown disabled with the reason.
 */
export function ReportFilterBar({ report, options, filters, onApply }: ReportFilterBarProps) {
  const [draft, setDraft] = useState(filters);
  const [from, setFrom] = useState(filters.range?.from ?? null);
  const [to, setTo] = useState(filters.range?.to ?? null);
  const [error, setError] = useState<string | null>(null);
  // Keep the draft in step when the URL changes from elsewhere (back button, clear).
  const [shown, setShown] = useState(filters);
  if (shown !== filters) {
    setShown(filters);
    setDraft(filters);
    setFrom(filters.range?.from ?? null);
    setTo(filters.range?.to ?? null);
    setError(null);
  }
  const change = (next: Partial<ReportFilters>) => {
    setDraft({ ...draft, ...next });
  };
  const active = countActiveFilters(filters);

  return (
    <Card className={styles.filterCard}>
      <form
        aria-label="Report filters"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const problem = validateRange(from, to, options.maxRangeDays);
          setError(problem);
          if (!problem) onApply({ ...draft, range: from && to ? { from, to } : null });
        }}
      >
        <div className={styles.filterGrid}>
          <DatePicker
            label="From"
            value={from}
            max={options.today}
            onChange={(value) => {
              setFrom(value);
              setError(null);
            }}
          />
          <DatePicker
            label="To"
            value={to}
            max={options.today}
            onChange={(value) => {
              setTo(value);
              setError(null);
            }}
            error={error ?? undefined}
          />
          <Select
            label="Fee type"
            options={options.purposes.map((purpose) => ({
              value: purpose,
              label: PURPOSE_LABELS[purpose],
            }))}
            value={draft.purpose ?? options.defaultPurpose}
            onChange={(value) => {
              change({
                purpose: value === options.defaultPurpose ? null : (value as Purpose | null),
              });
            }}
          />
          <Select
            label="Currency"
            options={options.currencies.map((currency) => ({ value: currency, label: currency }))}
            value={draft.currency ?? options.defaultCurrency}
            onChange={(value) => {
              change({ currency: value === options.defaultCurrency ? null : value });
            }}
          />
          <Select
            label="School"
            placeholder="All schools"
            clearable
            options={options.schools.map((school) => ({
              value: school.id,
              label: `${school.name} (${school.code})${school.isActive ? '' : ' — inactive'}`,
            }))}
            value={draft.schoolId}
            onChange={(schoolId) => {
              change({ schoolId });
            }}
          />
          <Select
            label="Category"
            placeholder="All categories"
            clearable
            options={[
              ...options.categories.map((category) => ({
                value: category.id,
                label: category.isActive ? category.name : `${category.name} (inactive)`,
              })),
              { value: 'UNASSIGNED', label: 'No category yet' },
            ]}
            value={draft.categoryId}
            onChange={(categoryId) => {
              change({ categoryId });
            }}
          />
          <Select
            label="Payment method"
            placeholder="All methods"
            clearable
            options={options.methods.map((method) => ({
              value: method,
              label: formatMethod(method),
            }))}
            value={draft.method}
            onChange={(method) => {
              change({ method });
            }}
            emptyText="No gateway payments yet"
            helperText={options.filters.paymentModeOffline.message}
          />
          {report === 'TRANSACTIONS' && (
            <Select
              label="Payment status"
              placeholder="All statuses"
              clearable
              options={options.statuses.map((status) => ({
                value: status,
                label: humanizeStatus(status),
              }))}
              value={draft.status}
              onChange={(value) => {
                change({ status: value as PaymentStatus | null });
              }}
            />
          )}
          <Select
            label="Exam cycle"
            placeholder="Not available"
            options={[]}
            value={null}
            onChange={() => undefined}
            disabled
            helperText={options.filters.examCycle.message}
          />
        </div>
        <div className={styles.filterFooter}>
          <p className={styles.muted}>
            Days are in {options.timeZone}. Without dates: {options.defaultPeriod.from} to{' '}
            {options.defaultPeriod.to}.
          </p>
          <div className={styles.inline}>
            {active > 0 && (
              <Button
                variant="tertiary"
                leadingIcon={<FilterX aria-hidden="true" />}
                onClick={() => {
                  onApply(NO_REPORT_FILTERS);
                }}
              >
                Clear filters ({active})
              </Button>
            )}
            <Button type="submit" variant="secondary" leadingIcon={<Filter aria-hidden="true" />}>
              Apply filters
            </Button>
          </div>
        </div>
      </form>
    </Card>
  );
}
