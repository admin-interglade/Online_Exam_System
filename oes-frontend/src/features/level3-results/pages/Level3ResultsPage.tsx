import { Link, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';

import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { EXAM_SCHEDULING_PATHS } from '@/features/exam-scheduling/access';

import { AttendanceTab } from '../components/AttendanceTab';
import { CertificatesTab } from '../components/CertificatesTab';
import { RankingsTab } from '../components/RankingsTab';
import { ResultsTab } from '../components/ResultsTab';

import styles from '../Level3Results.module.css';

/**
 * Exam day and afterwards for the Level 3 in-person exam: attendance, offline results, rankings,
 * publication and certificates. Every rule is enforced by the server; this screen sends requests
 * and shows what the server holds.
 */
export function Level3ResultsPage() {
  const { examId = '' } = useParams();
  return (
    <div className={styles.page}>
      <Link className={styles.back} to={EXAM_SCHEDULING_PATHS.detail(examId)}>
        <ArrowLeft aria-hidden="true" /> Back to the exam event
      </Link>
      <PageHeader
        title="Level 3 attendance and results"
        description="Record attendance, enter or upload results, rank students and publish."
      />
      <Tabs
        aria-label="Level 3 attendance and results"
        defaultValue="attendance"
        items={[
          {
            value: 'attendance',
            label: 'Attendance',
            content: <AttendanceTab examId={examId} />,
          },
          { value: 'results', label: 'Results', content: <ResultsTab examId={examId} /> },
          { value: 'rankings', label: 'Rankings', content: <RankingsTab examId={examId} /> },
          {
            value: 'certificates',
            label: 'Certificates',
            content: <CertificatesTab examId={examId} />,
          },
        ]}
      />
    </div>
  );
}
