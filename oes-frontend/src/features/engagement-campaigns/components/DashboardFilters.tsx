import { FilterX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { type DateRange } from '@/components/inputs/date-range';
import { DateRangeFilter } from '@/components/inputs/DateRangeFilter';
import { Select } from '@/components/inputs/Select';
import { ENGAGEMENT_CHANNELS, type EngagementChannel } from '@/types/engagement';

import {
  type DashboardFilters as Filters,
  hasActiveFilters,
  MAX_RANGE_DAYS,
  presetsFor,
} from '../dashboard-model';
import { CHANNEL_LABEL } from '../engagement-labels';

import styles from '../EngagementCampaigns.module.css';

export interface DashboardFiltersProps {
  filters: Filters;
  /** The period being shown: the chosen one, or the server's default. */
  range: DateRange;
  today: string;
  campaigns: ReadonlyArray<{ value: string; label: string }>;
  onChange: (filters: Filters) => void;
}

/** Campaign, channel and period. Each change is applied at once and kept in the URL. */
export function DashboardFilters({
  filters,
  range,
  today,
  campaigns,
  onChange,
}: DashboardFiltersProps) {
  return (
    <Card as="section" aria-label="Filters">
      <form
        aria-label="Filter engagement results"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <div className={styles.filters}>
          <Select
            label="Campaign"
            options={campaigns}
            value={filters.campaignId}
            placeholder="All campaigns"
            clearable
            onChange={(value) => {
              onChange({ ...filters, campaignId: value });
            }}
          />
          <Select
            label="Channel"
            options={ENGAGEMENT_CHANNELS.map((value) => ({ value, label: CHANNEL_LABEL[value] }))}
            value={filters.channel}
            placeholder="All channels"
            clearable
            onChange={(value) => {
              onChange({ ...filters, channel: value as EngagementChannel | null });
            }}
          />
          <DateRangeFilter
            className={styles.full}
            label="Period"
            value={range}
            max={today}
            maxDays={MAX_RANGE_DAYS}
            presets={presetsFor(today)}
            onChange={(next) => {
              onChange({ ...filters, range: next });
            }}
          />
        </div>
        {hasActiveFilters(filters) && (
          <Button
            variant="link"
            leadingIcon={<FilterX aria-hidden="true" />}
            onClick={() => {
              onChange({ campaignId: null, channel: null, range: null });
            }}
          >
            Clear filters
          </Button>
        )}
      </form>
    </Card>
  );
}
