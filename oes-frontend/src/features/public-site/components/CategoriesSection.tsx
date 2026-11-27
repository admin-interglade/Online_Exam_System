import { ArrowRight, Users } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { CtaLink } from '@/components/buttons/CtaLink';
import { Reveal } from '@/components/common/Reveal';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { Section } from '@/components/marketing/Section';
import { useExamCategories } from '@/hooks/use-public-site-queries';

import { CATEGORY_STEPS } from '../content/landing-content';

import styles from './CategoriesSection.module.css';

export interface CategoriesSectionProps {
  headingLevel?: 1 | 2;
  /** Hide the "Check eligibility" link, e.g. on the eligibility page itself. */
  hideEligibilityLink?: boolean;
}

/**
 * Categories: explains how students are grouped by age and grade, and lists the published
 * categories. Category rules live on the backend (OES-31/OES-39) and are never computed here.
 */
export function CategoriesSection({ headingLevel, hideEligibilityLink }: CategoriesSectionProps) {
  return (
    <Section
      id="categories"
      eyebrow="Categories"
      title="Compete with students your own age"
      description="Every student is placed in an age and grade category, so you are always measured against your peers."
      headingLevel={headingLevel}
    >
      <div className={styles.layout}>
        <Reveal className={styles.steps}>
          <h3 className={styles.stepsTitle}>How your category is decided</h3>
          <ol className={styles.stepList}>
            {CATEGORY_STEPS.map((step, index) => (
              <li key={step} className={styles.step}>
                <span className={styles.stepNumber} aria-hidden="true">
                  {index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          {!hideEligibilityLink && (
            <CtaLink to={ROUTES.ELIGIBILITY} variant="secondary" trailingIcon={<ArrowRight />}>
              Check eligibility
            </CtaLink>
          )}
        </Reveal>
        <Reveal order={1} className={styles.panel}>
          <CategoryList />
        </Reveal>
      </div>
    </Section>
  );
}

function CategoryList() {
  const { data: categories, isPending, isError, refetch, isFetching } = useExamCategories();

  if (isPending) {
    return (
      <div aria-busy="true" aria-label="Loading categories" className={styles.list}>
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} variant="block" height="var(--size-row-comfortable)" />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <ErrorState
        title="We couldn't load the categories"
        message="Please check your connection and try again."
        onRetry={() => void refetch()}
        retrying={isFetching}
      />
    );
  }

  if (!categories || categories.length === 0) {
    return (
      <div className={styles.pending}>
        <span className={styles.pendingIcon} aria-hidden="true">
          <Users />
        </span>
        <h3 className={styles.pendingTitle}>Categories will be announced soon</h3>
        <p className={styles.pendingText}>
          The age and grade groups for this program will be published here before registration
          opens.
        </p>
      </div>
    );
  }

  return (
    <ul className={styles.list}>
      {categories.map((category) => (
        <li key={category.id} className={styles.category}>
          <span className={styles.categoryName}>{category.name}</span>
          <span className={styles.categoryApplies}>{category.appliesTo}</span>
        </li>
      ))}
    </ul>
  );
}
