import { Link, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';

import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { EXAM_SCHEDULING_PATHS } from '@/features/exam-scheduling/access';

import { AdmitCardsTab } from '../components/AdmitCardsTab';
import { AllocationsTab } from '../components/AllocationsTab';
import { ShortlistTab } from '../components/ShortlistTab';
import { VenuesTab } from '../components/VenuesTab';

import styles from '../Level3.module.css';

/**
 * The Level 3 in-person exam for admins: shortlist the Level 2 qualifiers, manage venues and
 * slots, allocate students, and issue admit cards. Every rule is enforced by the server; this
 * screen sends requests and shows what the server holds.
 */
export function Level3Page() {
  const { examId = '' } = useParams();
  return (
    <div className={styles.page}>
      <Link className={styles.back} to={EXAM_SCHEDULING_PATHS.detail(examId)}>
        <ArrowLeft aria-hidden="true" /> Back to the exam event
      </Link>
      <PageHeader
        title="Level 3 in-person exam"
        description="Shortlist qualifiers, manage venues and slots, allocate students and issue admit cards."
      />
      <Tabs
        aria-label="Level 3 sections"
        defaultValue="shortlist"
        items={[
          { value: 'shortlist', label: 'Shortlist', content: <ShortlistTab examId={examId} /> },
          { value: 'venues', label: 'Venues and slots', content: <VenuesTab examId={examId} /> },
          {
            value: 'allocations',
            label: 'Allocations',
            content: <AllocationsTab examId={examId} />,
          },
          { value: 'cards', label: 'Admit cards', content: <AdmitCardsTab examId={examId} /> },
        ]}
      />
    </div>
  );
}
