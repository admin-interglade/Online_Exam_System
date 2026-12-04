import {
  type OrgDashboardFilterId,
  type OrgDashboardFilters,
} from '@/types/organization-dashboard';

/** What every Organization Admin dashboard widget receives from the page. */
export interface OrgWidgetProps {
  /** `false` when the backend says the capability does not exist yet. */
  available: boolean;
  /** Filters this widget's endpoint accepts (from the overview). */
  supported: readonly OrgDashboardFilterId[];
  /** The dashboard's applied filters; only `supported` ones are sent. */
  filters: OrgDashboardFilters;
  timeZone: string;
}
