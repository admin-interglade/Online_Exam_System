import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';

import { ExamWindowsTab } from '../components/ExamWindowsTab';
import { MaintenanceTab } from '../components/MaintenanceTab';
import { OperationsNav } from '../components/OperationsNav';
import { ThresholdsTab } from '../components/ThresholdsTab';

import styles from '../Operations.module.css';

/** Maintenance windows, exam monitoring windows and alert thresholds. */
export function SettingsPage() {
  return (
    <div className={styles.page}>
      <PageHeader
        title="Monitoring settings"
        description="Plan maintenance, set how long exams are watched closely, and tune alert thresholds."
      />
      <OperationsNav />
      <Tabs
        aria-label="Monitoring settings"
        defaultValue="maintenance"
        items={[
          { value: 'maintenance', label: 'Maintenance', content: <MaintenanceTab /> },
          { value: 'exam-windows', label: 'Exam windows', content: <ExamWindowsTab /> },
          { value: 'thresholds', label: 'Alert thresholds', content: <ThresholdsTab /> },
        ]}
      />
    </div>
  );
}
