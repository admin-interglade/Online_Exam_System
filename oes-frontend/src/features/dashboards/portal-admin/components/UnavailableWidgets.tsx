import { BellRing, FileUp } from 'lucide-react';

import { DashboardWidget } from './DashboardWidget';

/**
 * Sections F and G. The backend has no bulk-upload jobs or system alerts yet and its overview
 * says so (`available: false`); these cards say "not available" rather than showing zeros. When
 * the backend reports them available, their widgets replace these (contracts to be confirmed).
 */
export function BulkUploadsWidget() {
  return (
    <DashboardWidget
      title="Bulk uploads"
      icon={FileUp}
      description="Upload jobs and their status (pending, processing, completed, failed)."
      available={false}
    />
  );
}

export function SystemAlertsWidget() {
  return (
    <DashboardWidget
      title="System alerts"
      icon={BellRing}
      description="Operational alerts by severity."
      available={false}
    />
  );
}
