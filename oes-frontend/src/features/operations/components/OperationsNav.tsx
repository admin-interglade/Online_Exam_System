import { Activity, AlertTriangle, ClipboardCheck, LifeBuoy, Settings } from 'lucide-react';

import { TabLinks } from '@/components/common/TabLinks';

import { OPERATIONS_PATHS } from '../access';

/** Sub-navigation shared by every operations screen. */
export function OperationsNav() {
  return (
    <TabLinks
      aria-label="Operations sections"
      items={[
        {
          to: OPERATIONS_PATHS.alerts,
          label: 'Alerts',
          icon: <AlertTriangle aria-hidden="true" />,
          end: true,
        },
        {
          to: OPERATIONS_PATHS.incidents,
          label: 'Incidents',
          icon: <LifeBuoy aria-hidden="true" />,
        },
        {
          to: OPERATIONS_PATHS.examMonitoring,
          label: 'Exam monitoring',
          icon: <Activity aria-hidden="true" />,
        },
        {
          to: OPERATIONS_PATHS.readiness,
          label: 'Readiness',
          icon: <ClipboardCheck aria-hidden="true" />,
        },
        {
          to: OPERATIONS_PATHS.settings,
          label: 'Settings',
          icon: <Settings aria-hidden="true" />,
        },
      ]}
    />
  );
}
