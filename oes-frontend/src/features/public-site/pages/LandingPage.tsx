import { AboutSection } from '../components/AboutSection';
import { BenefitsSection } from '../components/BenefitsSection';
import { CategoriesSection } from '../components/CategoriesSection';
import { FeeSection } from '../components/FeeSection';
import { HeroSection } from '../components/HeroSection';
import { LevelsSection } from '../components/LevelsSection';
import { TestimonialsSection } from '../components/TestimonialsSection';

/**
 * Public landing page (OES-29). Read-only and unauthenticated: it shows no student data, and
 * its CTAs only link to the registration and login flows. Sections follow the ticket order;
 * the footer comes from PublicLayout.
 */
export function LandingPage() {
  return (
    <>
      <HeroSection />
      <AboutSection />
      <LevelsSection />
      <CategoriesSection />
      <FeeSection />
      <BenefitsSection />
      <TestimonialsSection />
    </>
  );
}
