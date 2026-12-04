import { useEffect } from 'react';
import { useLocation } from 'react-router';

import { ChallengeStagesSection } from '../components/ChallengeStagesSection';
import { ChallengeStatsBand } from '../components/ChallengeStatsBand';
import { FinalCtaSection } from '../components/FinalCtaSection';
import { HeroSection } from '../components/HeroSection';
import { HowItWorksSection } from '../components/HowItWorksSection';
import { LeaderboardPreview } from '../components/LeaderboardPreview';
import { OfferBanner } from '../components/OfferBanner';

/**
 * Public landing page (Figma "online-exam-portal", 01 Landing). Read-only and
 * unauthenticated: it shows no student data, and its CTAs only link to the quiz entry,
 * registration and sign-in flows. Program details live on /about, /exam-levels and the other
 * information pages linked from the footer.
 */
export function LandingPage() {
  const { hash } = useLocation();

  // Header links such as "How It Works" point at a section of this page.
  useEffect(() => {
    if (hash) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
  }, [hash]);

  return (
    <>
      <HeroSection />
      <OfferBanner />
      <ChallengeStagesSection />
      <ChallengeStatsBand />
      <LeaderboardPreview />
      <HowItWorksSection />
      <FinalCtaSection />
    </>
  );
}
