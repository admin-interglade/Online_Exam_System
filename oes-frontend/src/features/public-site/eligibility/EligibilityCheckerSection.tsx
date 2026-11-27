import { useRef, useState } from 'react';
import { SearchX } from 'lucide-react';

import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { Section } from '@/components/marketing/Section';
import {
  PUBLIC_SAMPLE_DATA,
  useEligibilityCheck,
  useEligibilityOptions,
} from '@/hooks/use-public-site-queries';
import { type EligibilityCheckRequest, type EligibilityFormOptions } from '@/types/public-site';

import { SampleDataNotice } from '../components/SampleDataNotice';
import { EligibilityForm } from './EligibilityForm';
import { EligibilityResultPanel } from './EligibilityResultPanel';

import styles from './EligibilityChecker.module.css';

/**
 * Eligibility checker (OES-31), the h1 of the /eligibility page. Sends the visitor's details to
 * the backend and shows its decision. React never computes or guesses a category.
 */
export function EligibilityCheckerSection() {
  return (
    <Section
      id="eligibility-checker"
      eyebrow="Eligibility checker"
      title="Find your exam category"
      description="Enter your date of birth and current grade to see which category you compete in and what to do next."
      headingLevel={1}
    >
      <div className={styles.content}>
        {PUBLIC_SAMPLE_DATA.eligibility && <SampleDataNotice subject="eligibility results" />}
        <CheckerContent />
      </div>
    </Section>
  );
}

function CheckerContent() {
  const { data, isPending, isError, refetch, isFetching } = useEligibilityOptions();

  if (isPending) {
    return (
      <div aria-busy="true" aria-label="Loading eligibility checker" className={styles.layout}>
        <Skeleton variant="block" height="var(--size-hero-visual)" />
        <Skeleton variant="block" height="var(--size-hero-visual)" />
      </div>
    );
  }

  if (isError) {
    return (
      <ErrorState
        title="We couldn't load the eligibility checker"
        message="Please check your connection and try again."
        onRetry={() => void refetch()}
        retrying={isFetching}
      />
    );
  }

  if (!data || data.grades.length === 0) {
    return (
      <EmptyState
        icon={SearchX}
        title="The eligibility checker will open soon"
        description="Eligibility rules for this program have not been published yet. Please check back before registration opens."
      />
    );
  }

  return <Checker options={data} />;
}

function Checker({ options }: { options: EligibilityFormOptions }) {
  const check = useEligibilityCheck();
  const formRef = useRef<HTMLFormElement>(null);
  const [isStale, setIsStale] = useState(false);
  const [checkedExamId, setCheckedExamId] = useState<string | null>(null);

  const runCheck = async (request: EligibilityCheckRequest) => {
    setIsStale(false);
    setCheckedExamId(request.examId);
    await check.mutateAsync(request);
  };

  return (
    <div className={styles.layout}>
      <div className={styles.formCard}>
        <EligibilityForm
          options={options}
          formRef={formRef}
          hasResult={check.isSuccess}
          onCheck={runCheck}
          onEdit={() => {
            if (check.isSuccess || check.isError) setIsStale(true);
          }}
        />
      </div>
      <EligibilityResultPanel
        result={check.data}
        error={isStale ? null : check.error}
        isPending={check.isPending}
        isStale={isStale}
        examId={checkedExamId}
        onEditDetails={() => {
          formRef.current?.querySelector<HTMLInputElement>('input[name="dateOfBirth"]')?.focus();
        }}
      />
    </div>
  );
}
