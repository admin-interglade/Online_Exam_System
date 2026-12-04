import {
  type SchoolDashboardFilterId,
  type SchoolDashboardFilters,
} from '@/types/school-admin-dashboard';

/** What every School Admin dashboard widget receives from the page. */
export interface SchoolWidgetProps {
  /** `false` when the backend says the capability does not exist yet. */
  available: boolean;
  /** Filters this widget's endpoint accepts (from the overview). */
  supported: readonly SchoolDashboardFilterId[];
  /** The dashboard's applied filters; only `supported` ones are sent. */
  filters: SchoolDashboardFilters;
  timeZone: string;
}
