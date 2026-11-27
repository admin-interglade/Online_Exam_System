import { ArrowRight } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { CtaLink } from '@/components/buttons/CtaLink';

import { AboutSection } from '../components/AboutSection';
import { BenefitsSection } from '../components/BenefitsSection';
import { CategoriesSection } from '../components/CategoriesSection';
import { LevelsSection } from '../components/LevelsSection';

import styles from './ProgramPages.module.css';

/** Closing call to action shared by the program information pages. */
function RegisterBand() {
  return (
    <div className={styles.band}>
      <p className={styles.bandText}>Ready to take part?</p>
      <CtaLink to={ROUTES.REGISTER} trailingIcon={<ArrowRight />}>
        Register now
      </CtaLink>
    </div>
  );
}

/** /about: program overview and benefits. */
export function AboutPage() {
  return (
    <>
      <AboutSection headingLevel={1} />
      <BenefitsSection />
      <RegisterBand />
    </>
  );
}

/** /exam-levels: the three levels in detail. */
export function ExamLevelsPage() {
  return (
    <>
      <LevelsSection headingLevel={1} />
      <RegisterBand />
    </>
  );
}

/**
 * /eligibility: how categories work and which are published. The interactive eligibility
 * checker (OES-31) needs a backend API and lands with that ticket.
 */
export function EligibilityPage() {
  return (
    <>
      <CategoriesSection headingLevel={1} hideEligibilityLink />
      <RegisterBand />
    </>
  );
}
