import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import { PageHeader } from '@/components/common/PageHeader';
import { Tabs } from '@/components/common/Tabs';
import { Spinner } from '@/components/loaders/Spinner';
import { useStudentAttempts } from '@/hooks/use-admin-support';

import { SUPPORT_PATHS } from '../access';
import { AttemptList } from '../components/AttemptList';
import { AttemptSearchForm } from '../components/AttemptSearchForm';
import { StudentSearchForm } from '../components/StudentSearchForm';
import { SupportFailureView } from '../components/SupportFailure';
import { checkId, describeSupportFailure, invalidIdFailure } from '../support-model';

import styles from '../AdminSupport.module.css';

/**
 * Support lookup: find a student by ID to list their attempts, or open one attempt's timeline by
 * its ID. The student ID lives in the address so back/forward and a shared link work; nothing is
 * kept in browser storage.
 */
export function SupportSearchPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState('student');

  const searched = params.get('studentId') ?? '';
  const checked = searched === '' ? null : checkId(searched);
  const studentId = checked && 'id' in checked ? checked.id : null;
  const attempts = useStudentAttempts(studentId);

  return (
    <div className={styles.page}>
      <PageHeader
        title="Student attempt timeline"
        description="Look up a student's exam attempts and the events recorded for each one."
      />
      <Tabs
        aria-label="Search by"
        value={tab}
        onChange={setTab}
        items={[
          {
            value: 'student',
            label: 'Student ID',
            content: (
              <StudentSearchForm
                initialValue={searched}
                loading={attempts.isFetching}
                onSearch={(id) => {
                  setParams({ studentId: id });
                }}
              />
            ),
          },
          {
            value: 'attempt',
            label: 'Attempt ID',
            content: (
              <AttemptSearchForm
                onOpen={(attemptId) => {
                  void navigate(SUPPORT_PATHS.timeline(attemptId));
                }}
              />
            ),
          },
        ]}
      />
      {checked && 'problem' in checked && (
        <SupportFailureView failure={invalidIdFailure('student')} />
      )}
      {studentId && attempts.isPending && attempts.fetchStatus !== 'idle' && (
        <Spinner label="Loading attempts" />
      )}
      {studentId && attempts.isError && (
        <SupportFailureView
          failure={describeSupportFailure(attempts.error, 'student')}
          retrying={attempts.isFetching}
          onRetry={() => void attempts.refetch()}
        />
      )}
      {studentId && attempts.data && <AttemptList data={attempts.data} />}
    </div>
  );
}
