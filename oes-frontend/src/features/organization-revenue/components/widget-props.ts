import { type RevenueParams } from '@/services/organization-revenue/organization-revenue-service';
import { type RevenueFilters, type RevenueOptions } from '@/types/organization-revenue';

import { type SectionState } from '../revenue-model';

/** What every revenue widget receives from the page. */
export interface RevenueWidgetProps {
  options: RevenueOptions;
  filters: RevenueFilters;
  /** The request parameters for the applied filters (same for every widget). */
  params: RevenueParams;
  section: SectionState;
  setSection: (next: Partial<SectionState>) => void;
}
