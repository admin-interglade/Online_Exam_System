import { ArrowRight } from 'lucide-react';

import { ROUTES } from '@/app/routes/paths';
import { CtaLink } from '@/components/buttons/CtaLink';

import { AboutSection } from '../components/AboutSection';
import { BenefitsSection } from '../components/BenefitsSection';
import { CategoriesSection } from '../components/CategoriesSection';
import { LevelsSection } from '../components/LevelsSection';
import { EligibilityCheckerSection } from '../eligibility/EligibilityCheckerSection';
import { ExamCalendarSection } from '../exam-calendar/ExamCalendarSection';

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

/** /eligibility: the eligibility checker (OES-31), then how categories work. */
export function EligibilityPage() {
  return (
    <>
      <EligibilityCheckerSection />
      <CategoriesSection hideEligibilityLink />
      <RegisterBand />
    </>
  );
}

/** /exam-calendar: published exam schedules and registration deadlines. */
export function ExamCalendarPage() {
  return (
    <>
      <ExamCalendarSection headingLevel={1} />
      <RegisterBand />
    </>
  );
}
